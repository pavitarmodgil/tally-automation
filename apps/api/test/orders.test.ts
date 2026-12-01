import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { placeCustomerOrder, voucherDate } from "../src/services/orders.ts";
import { readSettings } from "../src/settings.ts";
import { updateSettings } from "../src/services/settings.ts";
import {
  SYSTEM,
  TestClock,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

describe("voucher date", () => {
  it("is the invoice date unless a fixed date is set (TallyPrime EDU)", () => {
    const base = readSettings({});
    assert.equal(voucherDate(base, "2026-11-20"), "2026-11-20");
    const fixed = readSettings({ accounting: { dateMode: "fixed", fixedDate: "2025-04-01" } });
    assert.equal(voucherDate(fixed, "2026-11-20"), "2025-04-01");
  });
});

describe("staff order lifecycle", () => {
  let t: TestServer;
  let s: Seed;
  const clock = new TestClock("2026-03-31T17:00:00Z"); // 22:30 IST, 31 March (FY 2025-26)
  before(async () => {
    t = await startTestServer({}, { clock });
    s = await seed(t.ctx);
  });
  after(() => t.close());

  async function customerOrder(customerKey: keyof Seed["customers"] = "sunrise", qty = 4) {
    const customer = (await t.ctx.col.customers.findOne({ _id: s.customers[customerKey]._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, customer, {
      lines: [
        { itemId: s.items.kulfi._id, qty },
        { itemId: s.items.vanilla._id, qty: 1 },
      ],
      source: "web",
    });
    return order;
  }

  it("orders are numbered from #1001; approval allocates gapless per-FY invoice numbers", async () => {
    const staff = await loginAs(t, "staff");
    const a = await customerOrder();
    const b = await customerOrder();
    const c = await customerOrder();
    assert.equal(a.number, 1001);
    assert.equal(
      (await staff.post(`/api/admin/orders/${b._id}/reject`, { reason: "Duplicate order" })).status,
      200,
    );
    const ra = await staff.post(`/api/admin/orders/${a._id}/approve`);
    const rc = await staff.post(`/api/admin/orders/${c._id}/approve`);
    assert.equal(ra.body.order.invoiceNumber, "TA/25-26/0001");
    assert.equal(rc.body.order.invoiceNumber, "TA/25-26/0002", "the rejected order left no gap");
    assert.equal(ra.body.order.invoice.dueDate, "2026-04-15");
    assert.equal(ra.body.order.sync.state, "queued");
    const job = await t.ctx.col.syncJobs.findOne({ refId: a._id });
    assert.equal(job?.docNumber, "TA/25-26/0001");
    assert.equal(job?.state, "queued");
    // A new financial year restarts the series.
    clock.set("2026-03-31T19:00:00Z"); // 00:30 IST, 1 April
    const d = await customerOrder();
    const rd = await staff.post(`/api/admin/orders/${d._id}/approve`);
    assert.equal(rd.body.order.invoiceNumber, "TA/26-27/0001");
    clock.set("2026-03-31T17:00:00Z");
    assert.equal((await staff.post(`/api/admin/orders/${a._id}/approve`)).status, 409);
  });

  it("parallel approvals of one order produce exactly one invoice number and one sync job", async () => {
    const staff = await loginAs(t, "staff");
    const manager = await loginAs(t, "manager");
    const o = await customerOrder();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 ? staff : manager).post(`/api/admin/orders/${o._id}/approve`),
      ),
    );
    const ok = results.filter((r) => r.status === 200);
    assert.equal(ok.length, 1, results.map((r) => r.status).join(","));
    assert.ok(results.every((r) => r.status === 200 || r.status === 409));
    assert.equal(await t.ctx.col.syncJobs.countDocuments({ refId: o._id }), 1);
    const before = (await t.ctx.col.counters.findOne({ _id: "invoice:2025-26" }))!.seq;
    const next = await customerOrder();
    const approved = await staff.post(`/api/admin/orders/${next._id}/approve`);
    assert.equal(
      approved.body.order.invoice.seq,
      before + 1,
      "aborted transactions rolled the counter back",
    );
  });

  it("parallel approvals of different orders get distinct numbers", async () => {
    const staff = await loginAs(t, "staff");
    const orders = await Promise.all(Array.from({ length: 5 }, () => customerOrder()));
    const res = await Promise.all(
      orders.map((o) => staff.post(`/api/admin/orders/${o._id}/approve`)),
    );
    const numbers = res.map((r) => r.body.order.invoiceNumber);
    assert.equal(new Set(numbers).size, 5);
  });

  it("staff-created orders auto-approve; salesman orders go to review; discounts need permission", async () => {
    const staff = await loginAs(t, "staff");
    const created = await staff.post("/api/admin/orders", {
      customerId: s.customers.sunrise._id,
      lines: [{ itemId: s.items.fries._id, qty: 3, discountBp: 1000 }],
      customerNote: "Phone order",
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.order.status, "approved");
    assert.equal(created.body.order.pricing.lines[0].discountBp, 0, "staff can't discount");
    const manager = await loginAs(t, "manager");
    const disc = await manager.post("/api/admin/orders", {
      customerId: s.customers.sunrise._id,
      lines: [{ itemId: s.items.fries._id, qty: 3, discountBp: 1000 }],
    });
    assert.equal(disc.body.order.pricing.lines[0].discountBp, 1000);
    const quote = await manager.post("/api/admin/orders/quote", {
      customerId: s.customers.mysore._id,
      lines: [{ itemId: s.items.fries._id, qty: 1 }],
    });
    assert.equal(quote.body.quote.interstate, true);
    const salesman = await loginAs(t, "salesman");
    const own = await salesman.post("/api/admin/orders", {
      customerId: s.customers.corner._id,
      lines: [{ itemId: s.items.vanilla._id, qty: 1 }],
    });
    assert.equal(own.status, 201);
    assert.equal(own.body.order.status, "placed");
    assert.equal(own.body.order.creditHold, true, "credit hold is flagged for review");
    const notMine = await salesman.post("/api/admin/orders", {
      customerId: s.customers.sunrise._id,
      lines: [{ itemId: s.items.vanilla._id, qty: 1 }],
    });
    assert.equal(notMine.status, 403);
    const list = await salesman.get("/api/admin/orders?tab=all");
    assert.ok(list.body.orders.length >= 1);
    assert.ok(
      list.body.orders.every(
        (o: { customerId: string }) => o.customerId === s.customers.corner._id,
      ),
    );
    assert.equal((await salesman.get(`/api/admin/orders/${created.body.order.id}`)).status, 403);
    await updateSettings(t.ctx, SYSTEM, { orders: { autoApproveStaffOrders: false } });
    const manual = await staff.post("/api/admin/orders", {
      customerId: s.customers.sunrise._id,
      lines: [{ itemId: s.items.fries._id, qty: 1 }],
    });
    assert.equal(manual.body.order.status, "placed");
    await updateSettings(t.ctx, SYSTEM, { orders: { autoApproveStaffOrders: true } });
  });

  it("edits keep the agreed prices, are recorded as diffs, and only while placed", async () => {
    const staff = await loginAs(t, "staff");
    const o = await customerOrder("sunrise", 10);
    await t.ctx.col.items.updateOne({ _id: s.items.kulfi._id }, { $set: { basePricePaise: 9999 } });
    const edited = await staff.patch(`/api/admin/orders/${o._id}/lines`, {
      lines: [{ itemId: s.items.kulfi._id, qty: 6 }],
    });
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.body.order.pricing.lines.length, 1);
    assert.equal(edited.body.order.pricing.lines[0].unitPricePaise, 2500, "price locked");
    assert.deepEqual(
      edited.body.order.edits[0].changes.map((c: { fromQty: number; toQty: number }) => [
        c.fromQty,
        c.toQty,
      ]),
      [
        [10, 6],
        [1, 0],
      ],
    );
    await t.ctx.col.items.updateOne({ _id: s.items.kulfi._id }, { $set: { basePricePaise: 2500 } });
    const same = await staff.patch(`/api/admin/orders/${o._id}/lines`, {
      lines: [{ itemId: s.items.kulfi._id, qty: 6 }],
    });
    assert.equal(same.body.order.edits.length, 1, "no-op edits are not recorded");
    const bad = await staff.patch(`/api/admin/orders/${o._id}/lines`, {
      lines: [{ itemId: s.items.kulfi._id, qty: 5 }],
    });
    assert.equal(bad.status, 422);
    const notes = await staff.patch(`/api/admin/orders/${o._id}/notes`, {
      internalNote: "Call before delivery",
    });
    assert.equal(notes.body.order.internalNote, "Call before delivery");
    await staff.post(`/api/admin/orders/${o._id}/approve`);
    assert.equal(
      (await staff.patch(`/api/admin/orders/${o._id}/lines`, { lines: [] })).status,
      409,
    );
    const detail = await staff.get(`/api/admin/orders/${o._id}`);
    const titles = detail.body.timeline.map((e: { title: string }) => e.title);
    assert.ok(titles.some((x: string) => x.startsWith("Order edited")));
    assert.ok(titles.some((x: string) => x.startsWith("Approved")));
  });

  it("cancellation rules: before sync only; the queued job is cancelled too", async () => {
    const staff = await loginAs(t, "staff");
    const o = await customerOrder();
    await staff.post(`/api/admin/orders/${o._id}/approve`);
    const cancelled = await staff.post(`/api/admin/orders/${o._id}/cancel`, {
      reason: "Customer changed mind",
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.order.sync.state, "cancelled");
    assert.equal((await t.ctx.col.syncJobs.findOne({ refId: o._id }))?.state, "cancelled");
    const synced = await customerOrder();
    await staff.post(`/api/admin/orders/${synced._id}/approve`);
    await t.ctx.col.syncJobs.updateOne({ refId: synced._id }, { $set: { state: "synced" } });
    await t.ctx.col.orders.updateOne({ _id: synced._id }, { $set: { "sync.state": "synced" } });
    const refused = await staff.post(`/api/admin/orders/${synced._id}/cancel`, {
      reason: "Too late",
    });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "ALREADY_SYNCED_OR_SYNCING");
    assert.equal(
      (await staff.post(`/api/admin/orders/${o._id}/reject`, { reason: "nope" })).status,
      409,
    );
  });

  it("fulfilment moves forward, and delivery can record cash collected", async () => {
    const staff = await loginAs(t, "staff");
    const o = await customerOrder();
    assert.equal(
      (await staff.post(`/api/admin/orders/${o._id}/fulfilment`, { state: "packed" })).status,
      409,
      "not approved yet",
    );
    await staff.post(`/api/admin/orders/${o._id}/approve`);
    const slip = await staff.get(`/api/admin/orders/${o._id}/slip`);
    assert.match(slip.text, /Packing slip/);
    const picking = await staff.get("/api/admin/picking?date=2026-03-31");
    assert.ok(picking.body.items.some((i: { itemId: string }) => i.itemId === s.items.kulfi._id));
    const pickingHtml = await staff.get("/api/admin/picking?date=2026-03-31&format=html");
    assert.match(pickingHtml.text, /Picking summary/);
    assert.equal(
      (await staff.post(`/api/admin/orders/${o._id}/fulfilment`, { state: "packed" })).status,
      200,
    );
    const delivered = await staff.post(`/api/admin/orders/${o._id}/fulfilment`, {
      state: "delivered",
      cashCollectedPaise: 10000,
    });
    assert.equal(delivered.status, 200);
    assert.ok(delivered.body.receiptId);
    const receipt = await t.ctx.col.receipts.findOne({ _id: delivered.body.receiptId });
    assert.equal(receipt?.status, "confirmed");
    assert.equal(receipt?.allocations[0]?.orderId, o._id);
    assert.equal(
      (await staff.post(`/api/admin/orders/${o._id}/fulfilment`, { state: "packed" })).status,
      409,
    );
    const cancel = await staff.post(`/api/admin/orders/${o._id}/cancel`, {
      reason: "too late now",
    });
    assert.equal(cancel.status, 409);
  });

  it("lists with tabs, search, date filters and cursor pagination; invoice documents render", async () => {
    const owner = await loginAs(t, "owner");
    const page1 = await owner.get("/api/admin/orders?tab=all&limit=3");
    assert.equal(page1.body.orders.length, 3);
    assert.ok(page1.body.nextCursor);
    const page2 = await owner.get(
      `/api/admin/orders?tab=all&limit=3&cursor=${page1.body.nextCursor}`,
    );
    assert.ok(
      page2.body.orders.every(
        (o: { id: string }) => !page1.body.orders.some((p: { id: string }) => p.id === o.id),
      ),
    );
    const review = await owner.get("/api/admin/orders?tab=review");
    assert.ok(review.body.orders.every((o: { status: string }) => o.status === "placed"));
    const byNumber = await owner.get("/api/admin/orders?search=%231001");
    assert.equal(byNumber.body.orders[0].number, 1001);
    const byInvoice = await owner.get("/api/admin/orders?search=TA%2F25-26%2F0001");
    assert.equal(byInvoice.body.orders[0].invoiceNumber, "TA/25-26/0001");
    const byName = await owner.get(
      "/api/admin/orders?search=sunrise&from=2026-03-31&to=2026-03-31",
    );
    assert.ok(byName.body.orders.length > 0);
    assert.equal((await owner.get("/api/admin/orders?cursor=bad")).status, 400);
    const id = byInvoice.body.orders[0].id;
    const html = await owner.get(`/api/admin/orders/${id}/invoice?format=narrow`);
    assert.match(html.text, /class="doc narrow"/);
    assert.match(html.text, /Copy of the sales voucher/);
    const pdf = await fetch(`${t.url}/api/admin/orders/${id}/invoice.pdf`, {
      headers: { cookie: `ta_s=${owner.cookies.get("ta_s")}` },
    });
    assert.equal(pdf.status, 200);
    const css = await fetch(`${t.url}/api/docs/print.css`);
    assert.match(css.headers.get("content-type") ?? "", /text\/css/);
    const bulk = await owner.post("/api/admin/orders/bulk-approve", {
      orderIds: review.body.orders
        .slice(0, 2)
        .map((o: { id: string }) => o.id)
        .concat([id]),
    });
    assert.equal(bulk.body.results.at(-1).ok, false);
  });

  it("mode none: approval needs no sync job and the invoice is final", async () => {
    await updateSettings(t.ctx, SYSTEM, {
      accounting: { mode: "none" },
      invoicing: { eInvoiceApplies: true },
    });
    const staff = await loginAs(t, "staff");
    const o = await customerOrder();
    const r = await staff.post(`/api/admin/orders/${o._id}/approve`);
    assert.equal(r.body.order.sync.state, "not_applicable");
    assert.equal(await t.ctx.col.syncJobs.countDocuments({ refId: o._id }), 0);
    const html = await staff.get(`/api/admin/orders/${o._id}/invoice`);
    assert.match(html.text, /Order confirmation/);
    assert.match(html.text, /Not a tax invoice/);
    const cancelled = await staff.post(`/api/admin/orders/${o._id}/cancel`, {
      reason: "Wrong customer",
    });
    assert.equal(cancelled.status, 200);
    const doc = await staff.get(`/api/admin/orders/${o._id}/invoice`);
    assert.match(doc.text, /CANCELLED/);
    await updateSettings(t.ctx, SYSTEM, {
      accounting: { mode: "tally" },
      invoicing: { eInvoiceApplies: false },
    });
  });
});
