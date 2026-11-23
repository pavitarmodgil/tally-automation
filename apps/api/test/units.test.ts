import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { issueOrderLink } from "../src/services/links.ts";
import {
  Client,
  SYSTEM,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

describe("customer-facing unit names (item override)", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
  });
  after(() => t.close());

  it("is saved, shown in the customer catalog and CSV, and can be cleared", async () => {
    const m = await loginAs(t, "manager");
    const set = await m.patch(`/api/admin/items/${s.items.kulfi._id}`, { unitName: "cone" });
    assert.equal(set.status, 200, set.text);
    assert.equal((set.body as { item: { unitName?: string } }).item.unitName, "cone");

    const customer = new Client(t.url);
    const link = await issueOrderLink(t.ctx, SYSTEM, s.customers.sunrise);
    await customer.post("/api/c/session", { token: link.url.split("/o/")[1] });
    const catalog = (await customer.get("/api/c/catalog")).body as {
      items: Array<{ id: string; unit: string; unitName?: string }>;
    };
    const kulfi = catalog.items.find((i) => i.id === s.items.kulfi._id)!;
    assert.equal(kulfi.unitName, "cone");
    assert.equal(kulfi.unit, s.items.kulfi.unit, "Tally keeps its own unit");

    const csv = await m.get("/api/admin/items/export.csv");
    const [header, ...rows] = csv.text
      .replace(String.fromCharCode(0xfeff), "")
      .trim()
      .split(/\r?\n/);
    const col = header!.split(",").indexOf("unitName");
    assert.ok(col > 0, "unitName column exported");
    assert.ok(rows.some((r) => r.split(",")[col] === "cone"));

    const cleared = await m.patch(`/api/admin/items/${s.items.kulfi._id}`, { unitName: null });
    assert.equal((cleared.body as { item: { unitName?: string } }).item.unitName, undefined);
    const bad = await m.patch(`/api/admin/items/${s.items.kulfi._id}`, {
      unitName: "x".repeat(21),
    });
    assert.equal(bad.status, 400);
  });
});
