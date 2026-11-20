import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { parseCsv, toCsv } from "../src/services/csv.ts";
import { placeCustomerOrder } from "../src/services/orders.ts";
import {
  Client,
  PASSWORD,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

describe("collections", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
  });
  after(() => t.close());

  async function invoice(qty = 10) {
    const customer = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, customer, {
      lines: [{ itemId: s.items.vanilla._id, qty }],
      source: "web",
    });
    const staff = await loginAs(t, "staff");
    return (await staff.post(`/api/admin/orders/${order._id}/approve`)).body.order;
  }

  it("records receipts allocated oldest-first, numbered per FY, queued for Tally", async () => {
    const a = await invoice(10);
    const b = await invoice(10);
    const staff = await loginAs(t, "staff");
    const r = await staff.post("/api/admin/receipts", {
      customerId: s.customers.sunrise._id,
      amountPaise: a.totalPaise + 100,
      mode: "upi",
      reference: "UTR1",
    });
    assert.equal(r.status, 201, r.text);
    assert.match(r.body.receipt.number, /^RC\/\d\d-\d\d\/0001$/);
    assert.deepEqual(
      r.body.receipt.allocations.map((x: { orderId: string }) => x.orderId),
      [a.id, b.id],
    );
    assert.equal(r.body.receipt.sync.state, "queued");
    const explicit = await staff.post("/api/admin/receipts", {
      customerId: s.customers.sunrise._id,
      amountPaise: 500,
      mode: "cheque",
      allocations: [{ orderId: b.id, amountPaise: 500 }],
    });
    assert.equal(explicit.body.receipt.allocations[0].invoiceNumber, b.invoiceNumber);
    const tooMuch = await staff.post("/api/admin/receipts", {
      customerId: s.customers.sunrise._id,
      amountPaise: 100,
      mode: "cash",
      allocations: [{ orderId: b.id, amountPaise: 200 }],
    });
    assert.equal(tooMuch.status, 400);
    const foreign = await staff.post("/api/admin/receipts", {
      customerId: s.customers.mysore._id,
      amountPaise: 100,
      mode: "cash",
      allocations: [{ orderId: b.id, amountPaise: 100 }],
    });
    assert.equal(foreign.status, 400);
  });

  it("customer 'I've paid' stays pending until staff confirm or reject", async () => {
    await invoice(5);
    const customer = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { claimPayment } = await import("../src/services/receipts.ts");
    const p1 = await claimPayment(t.ctx, customer, { amountPaise: 1000, utr: "UTRPENDING01" });
    const p2 = await claimPayment(t.ctx, customer, { amountPaise: 2000, utr: "UTRPENDING02" });
    const staff = await loginAs(t, "staff");
    const pending = await staff.get("/api/admin/receipts?status=pending");
    assert.equal(pending.body.receipts.length, 2);
    assert.equal(pending.body.receipts[0].customerName, "Sunrise Bakery");
    const ok = await staff.post(`/api/admin/receipts/${p1._id}/confirm`, { amountPaise: 1100 });
    assert.equal(ok.body.receipt.status, "confirmed");
    assert.equal(ok.body.receipt.amountPaise, 1100);
    assert.equal((await staff.post(`/api/admin/receipts/${p1._id}/confirm`)).status, 409);
    const no = await staff.post(`/api/admin/receipts/${p2._id}/reject`, {
      reason: "UTR not found in bank",
    });
    assert.equal(no.body.receipt.status, "rejected");
    assert.equal(
      (await staff.post(`/api/admin/receipts/${p2._id}/reject`, { reason: "again" })).status,
      409,
    );
  });

  it("balances, ageing, adjustments (manager+), statement and payment request", async () => {
    const staff = await loginAs(t, "staff");
    const manager = await loginAs(t, "manager");
    const col = await staff.get("/api/admin/collections");
    const row = col.body.rows.find(
      (r: { customerId: string }) => r.customerId === s.customers.sunrise._id,
    );
    assert.ok(row.balancePaise > 0);
    assert.equal(col.body.totals.balancePaise >= row.balancePaise, true);
    assert.equal(
      (
        await staff.post("/api/admin/adjustments", {
          customerId: s.customers.sunrise._id,
          amountPaise: -100,
          reason: "Damaged box",
        })
      ).status,
      403,
    );
    const adj = await manager.post("/api/admin/adjustments", {
      customerId: s.customers.sunrise._id,
      amountPaise: -100,
      reason: "Damaged box",
    });
    assert.equal(adj.status, 201);
    const col2 = await staff.get("/api/admin/collections");
    const row2 = col2.body.rows.find(
      (r: { customerId: string }) => r.customerId === s.customers.sunrise._id,
    );
    assert.equal(row2.balancePaise, row.balancePaise - 100);
    const detail = await staff.get(`/api/admin/customers/${s.customers.sunrise._id}`);
    assert.equal(detail.body.receivables.balancePaise, row2.balancePaise);
    const statement = await staff.get(`/api/admin/customers/${s.customers.sunrise._id}/statement`);
    assert.match(statement.text, /Statement of account/);
    assert.match(statement.text, /Damaged box/);
    const pay = await staff.get(`/api/admin/customers/${s.customers.sunrise._id}/payment-request`);
    assert.match(pay.body.link, /^upi:\/\/pay/);
    const corner = await staff.get(`/api/admin/customers/${s.customers.corner._id}`);
    assert.equal(corner.body.receivables.balancePaise, 50000, "opening balance");
    assert.equal(corner.body.customer.creditHold, true);
  });

  it("salesmen see and record collections for their customers only", async () => {
    const salesman = await loginAs(t, "salesman");
    const col = await salesman.get("/api/admin/collections");
    assert.ok(
      col.body.rows.every((r: { customerId: string }) => r.customerId === s.customers.corner._id),
    );
    const ok = await salesman.post("/api/admin/receipts", {
      customerId: s.customers.corner._id,
      amountPaise: 1000,
      mode: "cash",
    });
    assert.equal(ok.status, 201);
    const no = await salesman.post("/api/admin/receipts", {
      customerId: s.customers.sunrise._id,
      amountPaise: 1000,
      mode: "cash",
    });
    assert.equal(no.status, 403);
    const receipts = await salesman.get("/api/admin/receipts");
    assert.ok(
      receipts.body.receipts.every(
        (r: { customerId: string }) => r.customerId === s.customers.corner._id,
      ),
    );
  });
});

describe("catalog, customers, CSV, registrations, settings, users, audit", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
  });
  after(() => t.close());

  it("items: validation, duplicate Tally names, inline toggles", async () => {
    const m = await loginAs(t, "manager");
    const bad = await m.post("/api/admin/items", {
      tallyName: 'Bad"Name',
      displayName: "x",
      hsn: "12",
      gstRateBp: 500,
      unit: "pcs",
      basePricePaise: 1,
    });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.issues.some((i: { path: string }) => i.path === "tallyName"));
    const dup = await m.post("/api/admin/items", {
      tallyName: "Kulfi_Punjabi_60ml",
      displayName: "x",
      hsn: "2105",
      gstRateBp: 500,
      unit: "pcs",
      basePricePaise: 1,
    });
    assert.equal(dup.status, 409);
    const created = await m.post("/api/admin/items", {
      tallyName: "Choco_Bar",
      displayName: "Choco Bar",
      hsn: "2105",
      gstRateBp: 1800,
      unit: "pcs",
      basePricePaise: 2000,
      packSize: 20,
      packLabel: "box",
      maxQty: 100,
    });
    assert.equal(created.status, 201);
    const toggled = await m.patch(`/api/admin/items/${created.body.item._id}`, {
      outOfStock: true,
      packSize: null,
      maxQty: null,
    });
    assert.equal(toggled.body.item.outOfStock, true);
    assert.equal(toggled.body.item.packSize, undefined);
    assert.equal(
      (await m.patch(`/api/admin/items/${created.body.item._id}`, { moq: 5, maxQty: 2 })).status,
      400,
    );
    const items = await m.get("/api/admin/items");
    assert.ok(items.body.items.length >= 5);
    const sticks = await m.post("/api/admin/categories", { name: "Sticks", sortOrder: 5 });
    const cat = await m.patch(`/api/admin/categories/${sticks.body.category.id}`, {
      name: "Sticks & Bars",
      sortOrder: 2,
    });
    assert.equal(cat.body.category.name, "Sticks & Bars");
    const cats = await m.get("/api/admin/categories");
    assert.ok(cats.body.categories.some((c: { name: string }) => c.name === "Kulfi"));
  });

  it("price lists and customer-specific prices", async () => {
    const m = await loginAs(t, "manager");
    const list = await m.post("/api/admin/price-lists", { name: "Distributor" });
    assert.equal(list.status, 201);
    assert.equal((await m.post("/api/admin/price-lists", { name: "Distributor" })).status, 409);
    const prices = await m.put(`/api/admin/price-lists/${list.body.priceList.id}/prices`, {
      [s.items.kulfi._id]: 2200,
      [s.items.vanilla._id]: null,
    });
    assert.equal(prices.body.priceList.prices[s.items.kulfi._id], 2200);
    await m.patch(`/api/admin/price-lists/${list.body.priceList.id}`, { name: "Distributor A" });
    const cp = await m.put(`/api/admin/customers/${s.customers.sunrise._id}/prices`, {
      [s.items.kulfi._id]: 2100,
    });
    assert.equal(cp.body.itemPrices[s.items.kulfi._id], 2100);
    const removed = await m.put(`/api/admin/customers/${s.customers.sunrise._id}/prices`, {
      [s.items.kulfi._id]: null,
    });
    assert.deepEqual(removed.body.itemPrices, {});
    const lists = await m.get("/api/admin/price-lists");
    assert.ok(lists.body.priceLists.some((l: { name: string }) => l.name === "Distributor A"));
  });

  it("customers: GSTIN validation, unique phones, search, links, session revoke", async () => {
    const m = await loginAs(t, "manager");
    const badGstin = await m.post("/api/admin/customers", {
      displayName: "X",
      tallyLedgerName: "X",
      gstin: "27AAPFU0939F1ZW",
    });
    assert.equal(badGstin.status, 400);
    const noState = await m.post("/api/admin/customers", {
      displayName: "X",
      tallyLedgerName: "X",
    });
    assert.equal(noState.status, 400);
    const ok = await m.post("/api/admin/customers", {
      displayName: "R&S Bakers",
      tallyLedgerName: "R&S Bakers",
      gstin: "27AAACR5055K1Z7",
      phones: ["90000 00010", "09000000011"],
    });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.body.customer.stateCode, "27");
    assert.equal(ok.body.customer.registrationType, "regular");
    assert.deepEqual(ok.body.customer.phones, ["+919000000010", "+919000000011"]);
    const clash = await m.post("/api/admin/customers", {
      displayName: "Y",
      tallyLedgerName: "Y",
      stateCode: "27",
      phones: ["+919000000010"],
    });
    assert.equal(clash.status, 409);
    const upd = await m.patch(`/api/admin/customers/${ok.body.customer.id}`, {
      creditDays: 21,
      notes: null,
    });
    assert.equal(upd.body.customer.creditDays, 21);
    assert.equal(
      (await m.patch(`/api/admin/customers/${ok.body.customer.id}`, { phones: ["+919000000001"] }))
        .status,
      409,
    );
    const found = await m.get("/api/admin/customers?search=r%26s");
    assert.equal(found.body.customers[0].displayName, "R&S Bakers");
    const byPhone = await m.get("/api/admin/customers?search=9000000010");
    assert.equal(byPhone.body.customers.length, 1);
    const link = await m.post(`/api/admin/customers/${ok.body.customer.id}/link`);
    assert.match(link.body.url, /\/o\/[A-Za-z0-9_-]{43}$/);
    const cust = new Client(t.url);
    await cust.post("/api/c/session", { token: link.body.url.split("/o/")[1] });
    assert.equal((await cust.get("/api/c/me")).body.customer.displayName, "R&S Bakers");
    const revoked = await m.post(`/api/admin/customers/${ok.body.customer.id}/revoke-sessions`);
    assert.equal(revoked.body.revoked, 1);
    assert.equal((await cust.get("/api/c/me")).body.customer, null);
    assert.equal((await cust.get("/api/c/orders")).status, 401);
    const salesman = await loginAs(t, "salesman");
    const mine = await salesman.get("/api/admin/customers");
    assert.deepEqual(
      mine.body.customers.map((c: { id: string }) => c.id),
      [s.customers.corner._id],
    );
    assert.equal(
      (await salesman.get(`/api/admin/customers/${s.customers.sunrise._id}`)).status,
      403,
    );
  });

  it("CSV export → import round-trips; formula injection is neutralised; bad rows are reported", async () => {
    const m = await loginAs(t, "manager");
    const exported = await m.get("/api/admin/customers/export.csv");
    assert.match(exported.headers.get("content-disposition") ?? "", /customers\.csv/);
    const dry = await m.post("/api/admin/customers/import", { csv: exported.text, dryRun: true });
    assert.equal(dry.body.report.errors.length, 0, JSON.stringify(dry.body.report.errors));
    assert.ok(
      dry.body.report.updated >= 3,
      JSON.stringify(dry.body.report) + exported.text.slice(0, 400),
    );
    const csv = toCsv([
      ["displayName", "tallyLedgerName", "phones", "stateCode", "priceList", "openingBalance"],
      ["New Shop", "New Shop", "9000000020;9000000021", "27", "HoReCa", "1,000.50"],
      ["Bad Shop", "Bad Shop", "123", "27", "", ""],
      ["Ghost", "Ghost", "", "27", "Nope", ""],
    ]);
    const real = await m.post("/api/admin/customers/import", { csv, dryRun: false });
    assert.equal(real.body.report.created, 1);
    assert.deepEqual(
      real.body.report.errors.map((e: { row: number }) => e.row),
      [3, 4],
    );
    const created = await t.ctx.col.customers.findOne({ tallyLedgerName: "New Shop" });
    assert.equal(created?.openingBalancePaise, 100050);
    const items = await m.get("/api/admin/items/export.csv");
    const itemDry = await m.post("/api/admin/items/import", { csv: items.text, dryRun: true });
    assert.equal(itemDry.body.report.errors.length, 0, JSON.stringify(itemDry.body.report.errors));
    const newItem = toCsv([
      ["tallyName", "displayName", "category", "hsn", "gstRate", "unit", "basePrice", "aliases"],
      ["Sugar_Cone", "Sugar Cone", "Kulfi", "2105", "18", "pcs", "12.50", "cone;sugar cone"],
      ["Bad", "Bad", "Nope", "2105", "18", "pcs", "1", ""],
    ]);
    const itemReal = await m.post("/api/admin/items/import", { csv: newItem, dryRun: false });
    assert.equal(itemReal.body.report.created, 1, JSON.stringify(itemReal.body));
    assert.equal(itemReal.body.report.errors.length, 1);
    assert.equal((await t.ctx.col.items.findOne({ tallyName: "Sugar_Cone" }))?.gstRateBp, 1800);
    assert.equal(
      toCsv([["=HYPERLINK(1)", "-5", "a,b", 'q"q']]),
      `'=HYPERLINK(1),-5,"a,b","q""q"\r\n`,
    );
    assert.deepEqual(parseCsv(String.fromCharCode(0xfeff) + `a,"b,c"\r\n"x""y",z\n\n`), [
      ["a", "b,c"],
      ['x"y', "z"],
    ]);
    assert.equal(
      (await m.post("/api/admin/customers/import", { csv: 'a\n"open', dryRun: true })).status,
      400,
    );
  });

  it("registrations can be approved into customers or dismissed", async () => {
    const { recordRegistration } = await import("../src/routes/admin/customers.ts");
    const a = await recordRegistration(t.ctx, "+919000000050", "New Cafe", "hi");
    const again = await recordRegistration(t.ctx, "9000000050", "New Cafe", "hello");
    assert.equal(again.created, false);
    const b = await recordRegistration(t.ctx, "+919000000051", undefined, "order");
    const staff = await loginAs(t, "staff");
    const list = await staff.get("/api/admin/registrations");
    assert.equal(list.body.registrations.length, 2);
    const approved = await staff.post(`/api/admin/registrations/${a.id}/approve`, {
      displayName: "New Cafe",
      tallyLedgerName: "New Cafe",
      stateCode: "27",
    });
    assert.equal(approved.status, 200, approved.text);
    assert.deepEqual(approved.body.customer.phones, ["+919000000050"]);
    assert.equal(
      (
        await staff.post(`/api/admin/registrations/${a.id}/approve`, {
          displayName: "x",
          tallyLedgerName: "x",
        })
      ).status,
      409,
    );
    assert.equal((await staff.post(`/api/admin/registrations/${b.id}/dismiss`)).status, 200);
    assert.equal((await staff.post(`/api/admin/registrations/${b.id}/dismiss`)).status, 404);
  });

  it("settings: owner-only edits, validated number formats and GSTIN/state consistency", async () => {
    const owner = await loginAs(t, "owner");
    const manager = await loginAs(t, "manager");
    const view = await manager.get("/api/admin/settings");
    assert.equal(view.body.settings.business.name, "Demo Frozen Foods");
    assert.equal(view.body.deployment.whatsappProvider, "simulator");
    assert.equal(
      (await manager.patch("/api/admin/settings", { business: { name: "X" } })).status,
      403,
    );
    const tooLong = await owner.patch("/api/admin/settings", {
      invoicing: { invoicePrefix: "TALLYX", invoiceFormat: "{prefix}/{fyfull}/{seq:00000}" },
    });
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.body.error.issues[0].message, /16 characters/);
    const wrongState = await owner.patch("/api/admin/settings", { business: { stateCode: "29" } });
    assert.equal(wrongState.status, 400);
    const ok = await owner.patch("/api/admin/settings", {
      accounting: { billWise: true, ledgers: { sales: "Sales @ GST" } },
      whatsapp: { staffAlertNumbers: ["9000000099"] },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.settings.accounting.ledgers.sales, "Sales @ GST");
    assert.equal(ok.body.settings.accounting.ledgers.cgst, "CGST", "deep merge keeps siblings");
    assert.deepEqual(ok.body.settings.whatsapp.staffAlertNumbers, ["+919000000099"]);
    const fixed = await owner.patch("/api/admin/settings", { accounting: { dateMode: "fixed" } });
    assert.equal(fixed.status, 400);
  });

  it("users: owner manages staff; at least one owner remains; password reset revokes sessions", async () => {
    const owner = await loginAs(t, "owner");
    const created = await owner.post("/api/admin/users", {
      username: "Desk2",
      name: "Desk Two",
      role: "staff",
      password: PASSWORD,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.user.username, "desk2");
    assert.equal(
      (
        await owner.post("/api/admin/users", {
          username: "desk2",
          name: "Dup",
          role: "staff",
          password: PASSWORD,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await owner.post("/api/admin/users", {
          username: "weak",
          name: "Weak",
          role: "staff",
          password: "123",
        })
      ).status,
      400,
    );
    const desk = new Client(t.url);
    assert.equal(
      (await desk.post("/api/admin/login", { username: "desk2", password: PASSWORD })).status,
      200,
    );
    const reset = await owner.post(`/api/admin/users/${created.body.user.id}/reset-password`, {
      password: "brand new passphrase",
    });
    assert.equal(reset.status, 200);
    assert.equal((await desk.get("/api/admin/me")).body.user, null);
    const deactivated = await owner.patch(`/api/admin/users/${created.body.user.id}`, {
      active: false,
      name: "Desk 2",
    });
    assert.equal(deactivated.body.user.active, false);
    assert.equal(
      (await desk.post("/api/admin/login", { username: "desk2", password: "brand new passphrase" }))
        .status,
      401,
    );
    const me = await owner.get("/api/admin/me");
    assert.equal(
      (await owner.patch(`/api/admin/users/${me.body.user.id}`, { role: "staff" })).status,
      400,
    );
    const users = await owner.get("/api/admin/users");
    assert.ok(users.body.users.length >= 5);
    assert.equal(JSON.stringify(users.body).includes("passwordHash"), false);
  });

  it("audit log records changes with before/after and redacts secrets", async () => {
    const owner = await loginAs(t, "owner");
    const log = await owner.get("/api/admin/audit?limit=200");
    const actions = new Set(log.body.entries.map((e: { action: string }) => e.action));
    for (const a of [
      "settings.update",
      "customer.create",
      "item.update",
      "priceList.prices",
      "user.create",
      "auth.login",
    ]) {
      assert.ok(actions.has(a), `missing ${a}`);
    }
    const settingsEntry = log.body.entries.find(
      (e: { action: string }) => e.action === "settings.update",
    );
    assert.ok(settingsEntry.before && settingsEntry.after);
    const filtered = await owner.get("/api/admin/audit?action=customer.&entityType=customer");
    assert.ok(
      filtered.body.entries.every((e: { action: string }) => e.action.startsWith("customer.")),
    );
    assert.equal(JSON.stringify(log.body).includes("scrypt$"), false);
    const page = await owner.get(
      `/api/admin/audit?before=${encodeURIComponent(new Date().toISOString())}&limit=5`,
    );
    assert.equal(page.body.entries.length, 5);
  });

  it("dashboard counts lead to actions", async () => {
    const owner = await loginAs(t, "owner");
    const d = await owner.get("/api/admin/dashboard");
    assert.equal(typeof d.body.toReview, "number");
    assert.equal(d.body.last7Days.length, 7);
    assert.equal(d.body.accountingMode, "tally");
    assert.equal(d.body.tally.transport, "bridge");
    assert.equal(d.body.pendingRegistrations, 0);
    const salesman = await loginAs(t, "salesman");
    const sd = await salesman.get("/api/admin/dashboard");
    assert.equal(sd.status, 200);
  });
});
