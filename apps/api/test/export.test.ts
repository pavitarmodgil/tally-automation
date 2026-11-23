import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { parseCsv } from "../src/services/csv.ts";
import { placeCustomerOrder } from "../src/services/orders.ts";
import { unzip, zip } from "../src/services/zip.ts";
import { loginAs, seed, startTestServer, type Seed, type TestServer } from "./helpers.ts";

describe("zip writer", () => {
  it("round-trips UTF-8 names and contents, and checks CRCs", () => {
    const buf = zip([
      { name: "a.csv", data: "x,y\r\n1,2\r\n" },
      { name: "नाम.txt", data: Buffer.from("हिंदी ₹") },
      { name: "empty.txt", data: "" },
    ]);
    const files = unzip(buf);
    assert.deepEqual([...files.keys()], ["a.csv", "नाम.txt", "empty.txt"]);
    assert.equal(files.get("नाम.txt")?.toString(), "हिंदी ₹");
    assert.equal(files.get("empty.txt")?.length, 0);
    const broken = Buffer.from(buf);
    broken.writeUInt8(broken.readUInt8(40) ^ 0xff, 40); // corrupt the first entry's data
    assert.throws(() => unzip(broken));
    assert.throws(() => unzip(Buffer.from("not a zip")), /not a zip/);
  });
});

describe("export all data (V-2.4)", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.kulfi._id, qty: 4 }],
      source: "web",
      customerNote: 'Back door, "please"',
    });
    const staff = await loginAs(t, "staff");
    assert.equal((await staff.post(`/api/admin/orders/${order._id}/approve`)).status, 200);
  });
  after(() => t.close());

  it("the owner downloads a ZIP of CSVs; it holds no secrets and is audited", async () => {
    const owner = await loginAs(t, "owner");
    const res = await fetch(new URL("/api/admin/export/all.zip", t.url), {
      headers: { cookie: [...owner.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/zip");
    assert.match(
      res.headers.get("content-disposition") ?? "",
      /^attachment; filename="tally-automation-export-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
    assert.equal(res.headers.get("cache-control"), "no-store");
    const files = unzip(Buffer.from(await res.arrayBuffer()));
    assert.deepEqual(
      [...files.keys()],
      [
        "README.txt",
        "customers.csv",
        "items.csv",
        "orders.csv",
        "order-lines.csv",
        "receipts.csv",
        "adjustments.csv",
        "price-lists.csv",
        "users.csv",
        "audit-log.csv",
        "settings.json",
      ],
    );
    const csv = (name: string) => parseCsv(files.get(name)!.toString("utf8"));

    const orders = csv("orders.csv");
    assert.deepEqual(orders[0]?.slice(0, 8), [
      "order",
      "placedAt",
      "customer",
      "tallyLedger",
      "source",
      "status",
      "fulfilment",
      "invoice",
    ]);
    const row = Object.fromEntries(orders[0]!.map((h, i) => [h, orders[1]![i]]));
    assert.equal(row.order, "#1001");
    assert.equal(row.customer, "Sunrise Bakery");
    assert.equal(row.status, "approved");
    assert.match(row.invoice ?? "", /^DF\/|^TA\//);
    assert.equal(row.total, "105.00");
    assert.equal(row.customerNote, 'Back door, "please"', "quotes survive the CSV round trip");

    const lines = csv("order-lines.csv");
    assert.deepEqual(lines[1]?.slice(0, 6), [
      "#1001",
      "Kulfi_Punjabi_60ml",
      "Punjabi Kulfi 60 ml",
      "2105",
      "pcs",
      "4",
    ]);
    assert.equal(csv("customers.csv")[0]?.[0], "displayName", "same columns as Import CSV");
    assert.equal(csv("items.csv").length, 5, "header + 4 seeded items");
    assert.deepEqual(csv("price-lists.csv")[1], ["HoReCa", "Vanilla_750ml_Combo", "70.00"]);

    const users = files.get("users.csv")!.toString();
    assert.match(users, /^username,name,role,active,phone/);
    assert.doesNotMatch(users, /scrypt|\$2[aby]\$|passwordHash/);
    const settings = JSON.parse(files.get("settings.json")!.toString());
    assert.equal(settings.business.name, "Demo Frozen Foods");
    assert.match(files.get("README.txt")!.toString(), /Keep it private/);
    const audit = await t.ctx.col.auditLog.findOne({ action: "data.export" });
    assert.equal(audit?.actor.name, "Test owner");
  });

  it("managers and staff cannot export", async () => {
    for (const role of ["manager", "staff"] as const) {
      const c = await loginAs(t, role);
      assert.equal((await c.get("/api/admin/export/all.zip")).status, 403, role);
    }
  });
});
