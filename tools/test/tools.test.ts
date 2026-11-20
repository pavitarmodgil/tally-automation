import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { validateGstin } from "@tally/core";
import { buildContext, createLogger, type AppContext } from "@tally/api";
import { testConfig } from "../../apps/api/test/helpers.ts";
import { displayFromTallyName, migrateLegacy } from "../migrate-legacy.ts";
import { DEMO_USERS, demoTallyMasters, fictionalGstin, seedDemo } from "../seed-demo.ts";

const dbName = () => `t_${randomUUID().replaceAll("-", "").slice(0, 20)}`;

describe("migrate-legacy (in-memory fixtures only)", () => {
  let client: MongoClient;
  let legacy: Db;
  let target: Db;
  before(async () => {
    client = await MongoClient.connect(process.env.TEST_MONGO_URI!, { ignoreUndefined: true });
    legacy = client.db(dbName());
    target = client.db(dbName());
    // Legacy shapes from backend/src/models/*.js and orderDbSchema in backend/server.js.
    await legacy.collection("customers").insertMany([
      { phone: "9000000001", name: "Customer A" },
      { phone: "9000000002", name: "Customer A" },
      { phone: "9000000003", name: "RS Bakers" },
      { phone: "12", name: "Broken" },
    ]);
    await legacy.collection("items").insertMany([
      { name: "Kulfi_Punjabi_60ml", rate: 286.286, gst: 5, unit: "bx" },
      { name: "FrenchFries_2.5Kg", rate: 114.29, gst: 5, unit: "PKT" },
    ]);
    await legacy.collection("orders").insertMany([
      {
        _id: new ObjectId(),
        customer: "Customer A",
        phone: "9000000001",
        items: [{ name: "Kulfi_Punjabi_60ml", qty: 10, finalPrice: 300.6 }],
        status: "sent",
        voucherNumber: "TA-3915C3",
        linkUsed: true,
        createdAt: new Date("2026-03-29T06:00:00Z"),
        sentAt: new Date("2026-03-29T07:00:00Z"),
      },
      {
        _id: new ObjectId(),
        customer: "RS Bakers",
        phone: "9000000003",
        items: [{ name: "FrenchFries_2.5Kg", qty: 5, finalPrice: 120 }],
        status: "pending",
        linkUsed: true,
        createdAt: new Date("2026-03-30T06:00:00Z"),
      },
      {
        _id: new ObjectId(),
        customer: "Ghost",
        phone: "9000000009",
        items: [],
        status: "pending",
        createdAt: new Date("2026-03-30T07:00:00Z"),
      },
      {
        _id: new ObjectId(),
        customer: "Customer A",
        phone: "9000000001",
        items: [{ name: "Unknown", qty: 1, finalPrice: 1 }],
        status: "pending",
        createdAt: new Date("2026-03-30T08:00:00Z"),
      },
    ]);
  });
  after(async () => {
    await legacy.dropDatabase();
    await target.dropDatabase();
    await client.close();
  });

  const snapshot = async (db: Db) =>
    JSON.stringify(
      await Promise.all(
        ["customers", "items", "orders"].map((c) =>
          db.collection(c).find().sort({ _id: 1 }).toArray(),
        ),
      ),
    );

  it("dry run writes nothing; apply imports; re-runs are idempotent; legacy is never modified", async () => {
    const before = await snapshot(legacy);
    const dry = await migrateLegacy(legacy, target, {
      apply: false,
      now: new Date("2026-11-20T00:00:00Z"),
    });
    assert.equal(dry.customers.created, 2);
    assert.equal(dry.customers.existing, 1, "second phone of Customer A merges into one customer");
    assert.deepEqual(dry.customers.skipped, ["Broken (invalid phone)"]);
    assert.equal(dry.orders.created, 2);
    assert.equal(dry.orders.skipped.length, 2);
    assert.equal(await target.collection("customers").countDocuments(), 0);

    const applied = await migrateLegacy(legacy, target, {
      apply: true,
      now: new Date("2026-11-20T00:00:00Z"),
    });
    assert.equal(applied.items.created, 2);
    assert.deepEqual(applied.items.needHsn.sort(), ["FrenchFries_2.5Kg", "Kulfi_Punjabi_60ml"]);
    const customerA = await target
      .collection("customers")
      .findOne({ tallyLedgerName: "Customer A" });
    assert.deepEqual(customerA?.phones, ["+919000000001", "+919000000002"]);
    const kulfi = await target.collection("items").findOne({ tallyName: "Kulfi_Punjabi_60ml" });
    assert.equal(kulfi?.basePricePaise, 28629);
    assert.equal(kulfi?.displayName, "Kulfi Punjabi 60ml");
    const orders = await target.collection("orders").find().sort({ number: 1 }).toArray();
    assert.deepEqual(
      orders.map((o) => [o.number, o.status, o.legacy]),
      [
        [1001, "approved", true],
        [1002, "cancelled", true],
      ],
    );
    assert.equal(orders[0]?.invoice.number, "TA-3915C3");
    assert.equal(
      orders[0]?.pricing.totals.grandTotalPaise,
      300600,
      "finalPrice treated as GST-inclusive",
    );
    assert.equal(orders[0]?.sync.state, "synced");

    const again = await migrateLegacy(legacy, target, { apply: true });
    assert.equal(again.customers.created + again.items.created + again.orders.created, 0);
    assert.equal(again.orders.existing, 2);
    assert.equal(await snapshot(legacy), before, "legacy database unchanged");
    assert.equal(
      (await target.collection("counters").findOne({ _id: "order" as never }))?.seq,
      1002,
    );
  });

  it("derives display names from Tally names", () => {
    assert.equal(displayFromTallyName("FrenchFries_2.5Kg"), "French Fries 2.5Kg");
  });
});

describe("seed-demo", () => {
  let ctx: AppContext;
  before(async () => {
    ctx = await buildContext(testConfig(), { logger: createLogger("silent") });
  });
  after(() => ctx.client.close());

  it("creates fictional demo data with valid-format GSTINs and fake phones", async () => {
    const seed = await seedDemo(ctx);
    assert.equal(Object.keys(seed.customers).length, 6);
    for (const c of Object.values(seed.customers)) {
      for (const p of c.phones) assert.match(p, /^\+9190000000\d\d$/);
      if (c.gstin) assert.equal(validateGstin(c.gstin).valid, true);
    }
    assert.equal(await ctx.col.users.countDocuments(), DEMO_USERS.length);
    assert.ok((await ctx.col.orders.countDocuments({ status: "approved" })) >= 6);
    assert.equal(await ctx.col.orders.countDocuments({ status: "placed" }), 1);
    const masters = demoTallyMasters(seed.ledgerNames);
    assert.ok(masters.ledgers.includes("Annapurna Sweets & Snacks"));
    assert.equal(validateGstin(fictionalGstin("27", "AABCD1234E")).valid, true);
  });

  it("is refused in production", async () => {
    await assert.rejects(
      () => seedDemo({ ...ctx, config: { ...ctx.config, isProduction: true } }),
      /refused in production/,
    );
  });
});
