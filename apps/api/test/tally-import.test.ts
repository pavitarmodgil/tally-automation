import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { HttpBridgeApi, runOnce } from "@tally/bridge";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import type { ImportView } from "../src/services/tally-import.ts";
import {
  displayNameFor,
  importWanted,
  similarNames,
  storeImport,
} from "../src/services/tally-import.ts";
import type { Client } from "./helpers.ts";
import { loginAs, seed, startTestServer, type Seed, type TestServer } from "./helpers.ts";

describe("import from Tally (V-1.15)", () => {
  let t: TestServer;
  let s: Seed;
  let tally: FakeTally;
  let owner: Client;
  let key = "";

  before(async () => {
    tally = await startFakeTally({
      masters: {
        company: "Demo Frozen Foods",
        ledgers: ["Sales", "Sunrise Bakery", "Mysore Cafe", "Green Leaf Mart", "Bad Data Co"],
        stockItems: [
          // Same as the app.
          {
            name: "Kulfi_Punjabi_60ml",
            baseUnits: "pcs",
            group: "Kulfi",
            hsn: "2105",
            gstRateBp: 500,
          },
          // HSN and rate changed in Tally.
          { name: "FrenchFries_2.5Kg", baseUnits: "PKT", hsn: "20041000", gstRateBp: 500 },
          // New, with a group that matches an existing category (case differs).
          {
            name: "Kulfi_Mango_60ml",
            baseUnits: "pcs",
            group: "kulfi",
            hsn: "2105",
            gstRateBp: 500,
          },
          // New, with a new group.
          { name: "Paneer_200g", baseUnits: "pcs", group: "Dairy", hsn: "0406", gstRateBp: 500 },
          // New but no HSN: cannot import.
          { name: "Loose_Ice", baseUnits: "pcs", gstRateBp: 500 },
        ],
        units: ["pcs", "PKT"],
        debtors: [
          // Same name as the app; Tally adds a GSTIN and address.
          {
            name: "Sunrise Bakery",
            gstin: "27AAPFU0939F1ZV",
            state: "Maharashtra",
            address: ["Shop 4, FC Road", "Pune"],
            pincode: "411005",
          },
          // New customer with a mobile.
          {
            name: "Green Leaf Mart",
            state: "Maharashtra",
            address: ["Baner"],
            mobile: "98200 11111",
          },
          // New, mobile already used by Sunrise; bad GSTIN; state still known.
          { name: "Bad Data Co", gstin: "27AAAAA0000A1Z0", state: "Orissa", mobile: "9000000001" },
          // New, nothing usable: no GSTIN, no state.
          { name: "Nowhere Traders" },
        ],
      },
    });
    t = await startTestServer({ TALLY_URL: tally.url });
    s = await seed(t.ctx);
    owner = await loginAs(t, "owner");
    key = (await owner.post("/api/admin/sync/bridge-key")).body.key;
  });
  after(async () => {
    await t.close();
    await tally.close();
  });

  const view = async () => (await owner.get("/api/admin/tally-import")).body as ImportView;
  const bridgeRound = () => runOnce({ api: new HttpBridgeApi(t.url, key), tallyUrl: tally.url });

  it("asks the bridge once, then shows new / changed / missing rows", async () => {
    const empty = await view();
    assert.equal(empty.fetchedAt, null);
    assert.equal(empty.waiting, false);
    assert.deepEqual(empty.items, { rows: [], same: 0, missing: [] });

    const asked = await owner.post("/api/admin/tally-import/request");
    assert.equal(asked.status, 202);
    assert.equal((asked.body as ImportView).waiting, true);

    await bridgeRound();
    const v = await view();
    assert.equal(v.waiting, false);
    assert.ok(v.fetchedAt);
    assert.equal(v.bridge.online, true);
    assert.equal(v.bridge.agentVersion, "1.1.0");

    // A second round does not fetch again until asked.
    const before = tally.requests.length;
    await bridgeRound();
    assert.equal(tally.requests.slice(before).filter((r) => r.includes("TA Import")).length, 0);

    const items = Object.fromEntries(v.items.rows.map((r) => [r.name, r]));
    assert.equal(v.items.same, 1);
    assert.deepEqual(v.items.missing, ["Mango_Kulfi", "Vanilla_750ml_Combo"]);
    assert.deepEqual(items["FrenchFries_2.5Kg"]?.changes, [
      { field: "hsn", label: "HSN", from: "2004", to: "20041000" },
      { field: "gstRateBp", label: "GST", from: "12%", to: "5%" },
    ]);
    assert.equal(items["Paneer_200g"]?.summary, "pcs · HSN 0406 · 5% GST · group Dairy");
    assert.equal(
      items["Loose_Ice"]?.problem,
      "No HSN code in Tally (4–8 digits), on the item or its stock group.",
    );
    assert.deepEqual(
      v.items.rows.map((r) => [r.name, r.status]),
      [
        ["FrenchFries_2.5Kg", "changed"],
        ["Kulfi_Mango_60ml", "new"],
        ["Loose_Ice", "new"],
        ["Paneer_200g", "new"],
      ],
    );

    const cust = Object.fromEntries(v.customers.rows.map((r) => [r.name, r]));
    assert.deepEqual(v.customers.missing, ["Corner Kirana", "Mysore Cafe"]);
    assert.deepEqual(
      cust["Sunrise Bakery"]?.changes.map((c) => [c.field, c.to]),
      [
        ["gstin", "27AAPFU0939F1ZV"],
        ["address", "Shop 4, FC Road, Pune 411005"],
      ],
    );
    assert.equal(cust["Green Leaf Mart"]?.summary, "Unregistered · Maharashtra · +91 98200 11111");
    assert.equal(cust["Bad Data Co"]?.problem, undefined);
    assert.equal(cust["Bad Data Co"]?.summary, "Unregistered · Odisha");
    assert.deepEqual(cust["Bad Data Co"]?.notes, [
      "GSTIN 27AAAAA0000A1Z0 in Tally is not valid; left out.",
      "Mobile +91 90000 00001 already belongs to another customer; left out.",
    ]);
    assert.equal(cust["Nowhere Traders"]?.problem, "No GSTIN or state in Tally.");
  });

  it("imports only the selected rows; new items stay hidden until priced", async () => {
    const r = await owner.post("/api/admin/tally-import/apply", {
      items: ["FrenchFries_2.5Kg", "Kulfi_Mango_60ml", "Paneer_200g", "Loose_Ice", "Not_In_Tally"],
      customers: ["Sunrise Bakery", "Green Leaf Mart", "Bad Data Co", "Nowhere Traders"],
    });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.body, {
      created: { items: 2, customers: 2 },
      updated: { items: 1, customers: 1 },
      skipped: ["Loose_Ice", "Not_In_Tally", "Nowhere Traders"],
      failed: [],
    });

    const fries = await t.ctx.col.items.findOne({ _id: s.items.fries._id });
    assert.equal(fries?.hsn, "20041000");
    assert.equal(fries?.gstRateBp, 500);
    assert.equal(fries?.basePricePaise, 11429, "price untouched");

    const mango = await t.ctx.col.items.findOne({ tallyName: "Kulfi_Mango_60ml" });
    assert.equal(mango?.displayName, "Kulfi Mango 60ml");
    assert.equal(mango?.active, false);
    assert.equal(mango?.basePricePaise, 0);
    const kulfiCat = await t.ctx.col.categories.findOne({ name: "Kulfi" });
    assert.equal(mango?.categoryId, kulfiCat?._id, "matched the existing category");
    const paneer = await t.ctx.col.items.findOne({ tallyName: "Paneer_200g" });
    const dairy = await t.ctx.col.categories.findOne({ name: "Dairy" });
    assert.ok(dairy && paneer?.categoryId === dairy._id, "created the Dairy category");

    const sunrise = await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id });
    assert.equal(sunrise?.gstin, "27AAPFU0939F1ZV");
    assert.equal(sunrise?.registrationType, "regular");
    assert.deepEqual(sunrise?.phones, ["+919000000001"], "phones untouched");
    const green = await t.ctx.col.customers.findOne({ tallyLedgerName: "Green Leaf Mart" });
    assert.deepEqual(green?.phones, ["+919820011111"]);
    assert.equal(green?.stateCode, "27");
    const bad = await t.ctx.col.customers.findOne({ tallyLedgerName: "Bad Data Co" });
    assert.equal(bad?.gstin, undefined);
    assert.equal(bad?.stateCode, "21");
    assert.deepEqual(bad?.phones, []);

    const audit = await t.ctx.col.auditLog.findOne({ action: "tally_import.apply" });
    assert.equal(audit?.actor.name, "Test owner");

    // Imported rows are now "same"; only the unfixable ones are left.
    const v = await view();
    assert.deepEqual(
      v.items.rows.map((x) => x.name),
      ["Loose_Ice"],
    );
    assert.deepEqual(
      v.customers.rows.map((x) => x.name),
      ["Nowhere Traders"],
    );
  });

  it("keeps going when a row fails; adds a WhatsApp number only when there is none", async () => {
    await t.ctx.col.customers.updateOne({ _id: s.customers.corner._id }, { $set: { phones: [] } });
    await storeImport(t.ctx, {
      stockItems: [{ name: "Mango_Kulfi", unit: 'p"cs', hsn: "2105", gstRateBp: 500 }],
      debtors: [
        { name: "Corner Kirana", stateName: "Atlantis", mobile: "98200 22222" },
        { name: "Mysore Cafe", mobile: "not a number" },
        { name: "Sunrise Bakery (Pune)", stateName: "Maharashtra" },
      ],
    });
    const v = await view();
    const corner = v.customers.rows.find((r) => r.name === "Corner Kirana");
    assert.deepEqual(corner?.changes, [
      { field: "phones", label: "WhatsApp", from: "—", to: "+91 98200 22222" },
    ]);
    assert.deepEqual(corner?.notes, ['State "Atlantis" in Tally is not a GST state name.']);
    // Mysore already has a number, so Tally's (invalid) mobile is not even looked at.
    assert.equal(v.customers.same, 1);
    const twin = v.customers.rows.find((r) => r.name === "Sunrise Bakery (Pune)");
    assert.equal(twin?.similarTo, "Sunrise Bakery");
    assert.match(twin?.notes[0] ?? "", /Looks like "Sunrise Bakery" in the app/);

    const r = await owner.post("/api/admin/tally-import/apply", {
      items: ["Mango_Kulfi"],
      customers: ["Corner Kirana"],
    });
    assert.deepEqual(r.body, {
      created: { items: 0, customers: 0 },
      updated: { items: 0, customers: 1 },
      skipped: [],
      failed: [{ name: "Mango_Kulfi", error: "unit: Cannot contain double quotes or line breaks" }],
    });
    const after = await t.ctx.col.customers.findOne({ _id: s.customers.corner._id });
    assert.deepEqual(after?.phones, ["+919820022222"]);
    assert.equal(after?.stateCode, "27", "unknown state name leaves the state alone");
  });

  it("needs a fetch first and the right permissions", async () => {
    const staff = await loginAs(t, "staff");
    assert.equal((await staff.get("/api/admin/tally-import")).status, 403);
    assert.equal((await staff.post("/api/admin/tally-import/request")).status, 403);
    // A manager has both permissions; owner-only actions are not involved.
    const manager = await loginAs(t, "manager");
    assert.equal((await manager.get("/api/admin/tally-import")).status, 200);

    await t.ctx.col.tallyImport.deleteMany({});
    const r = await owner.post("/api/admin/tally-import/apply", { items: ["x"], customers: [] });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "NOTHING_FETCHED");
  });

  it("a company Tally does not have shows Tally's error, not 'everything matches'", async () => {
    // Found on 2026-12-01 with a real company's masters: Settings still said "My Company",
    // Tally answered with a LINEERROR, and the page read that as two empty, matching lists.
    const real = tally.masters.company;
    tally.masters.company = "Some Other Company";
    try {
      await owner.post("/api/admin/tally-import/request");
      await bridgeRound();
      const v = await view();
      assert.equal(v.waiting, false);
      assert.match(v.error ?? "", /Could not set 'SVCurrentCompany'/);
      assert.deepEqual(v.items.rows, []);
      assert.deepEqual(v.customers.rows, []);
    } finally {
      tally.masters.company = real;
    }
    await owner.post("/api/admin/tally-import/request");
    await bridgeRound();
    assert.equal((await view()).error, null);
  });

  it("rejects malformed bridge lists", async () => {
    const res = await fetch(new URL("/api/bridge/import", t.url), {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ stockItems: [{ name: "" }], debtors: [] }),
    });
    assert.equal(res.status, 400);
    const anon = await fetch(new URL("/api/bridge/import", t.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stockItems: [], debtors: [] }),
    });
    assert.equal(anon.status, 401);
  });

  it("helpers: display names and when to fetch", () => {
    assert.equal(displayNameFor("Kulfi__Punjabi_60ml "), "Kulfi Punjabi 60ml");
    assert.equal(similarNames("Corner Kirana Stores", "Corner Kirana"), true);
    assert.equal(similarNames("Kulfi_Mango", "kulfi mango"), true);
    assert.equal(similarNames("Mysore Cafe", "Corner Kirana"), false);
    assert.equal(similarNames("Ice", "Ice cream"), false, "too short to judge");
    const a = new Date("2026-01-01T00:00:00Z");
    const b = new Date("2026-01-01T00:01:00Z");
    assert.equal(importWanted(null, undefined), false);
    assert.equal(importWanted({ importRequestedAt: a }, undefined), true);
    assert.equal(importWanted({ importRequestedAt: b }, a), true);
    assert.equal(importWanted({ importRequestedAt: a }, b), false);
  });
});
