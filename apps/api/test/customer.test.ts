import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { issueOrderLink } from "../src/services/links.ts";
import { sha256 } from "../src/services/crypto.ts";
import {
  Client,
  SYSTEM,
  TestClock,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

async function customerClient(
  t: TestServer,
  customerId: string,
  draft?: Array<{ itemId: string; qty: number }>,
) {
  const customer = (await t.ctx.col.customers.findOne({ _id: customerId }))!;
  const link = await issueOrderLink(t.ctx, SYSTEM, customer, { draft });
  const token = link.url.split("/o/")[1]!;
  const c = new Client(t.url);
  const r = await c.post("/api/c/session", { token });
  assert.equal(r.status, 200, r.text);
  return { c, token, draft: r.body.draft };
}

describe("customer links, ordering and account", () => {
  let t: TestServer;
  let s: Seed;
  const clock = new TestClock("2026-03-10T05:30:00Z");
  before(async () => {
    t = await startTestServer({}, { clock });
    s = await seed(t.ctx);
  });
  after(() => t.close());

  it("a GET of /o/<token> (link preview crawler) does not consume the token", async () => {
    const link = await issueOrderLink(t.ctx, SYSTEM, s.customers.sunrise);
    const token = link.url.split("/o/")[1]!;
    assert.match(link.url, /^http:\/\/localhost:5173\/o\/[A-Za-z0-9_-]{43}$/);
    await fetch(`${t.url}/o/${token}`);
    const stored = await t.ctx.col.orderLinks.findOne({ _id: sha256(token) });
    assert.equal(stored?.usedAt, undefined);
    assert.equal(
      await t.ctx.col.orderLinks.countDocuments({ _id: token }),
      0,
      "only the hash is stored",
    );
  });

  it("exchanges once; same browser continues; another browser is refused with a WhatsApp link", async () => {
    const { c, token } = await customerClient(t, s.customers.sunrise._id);
    assert.ok(c.cookies.get("ta_c"));
    const again = await c.post("/api/c/session", { token });
    assert.equal(again.status, 200);
    const other = new Client(t.url);
    const refused = await other.post("/api/c/session", { token });
    assert.equal(refused.status, 410);
    assert.equal(refused.body.error.code, "LINK_USED");
    assert.equal(refused.body.error.whatsappUrl, "https://wa.me/919000000099?text=order");
    const bogus = await other.post("/api/c/session", { token: "A".repeat(43) });
    assert.equal(bogus.body.error.code, "LINK_INVALID");
    assert.equal((await other.post("/api/c/session", { token: "x" })).status, 400);
  });

  it("expired links are refused", async () => {
    const link = await issueOrderLink(t.ctx, SYSTEM, s.customers.sunrise);
    clock.advance(8 * 24 * 3600_000);
    const r = await new Client(t.url).post("/api/c/session", { token: link.url.split("/o/")[1] });
    assert.equal(r.body.error.code, "LINK_EXPIRED");
    clock.set("2026-03-10T05:30:00Z");
  });

  it("without a session the customer API says so and offers WhatsApp", async () => {
    const anon = new Client(t.url);
    const me = await anon.get("/api/c/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.customer, null);
    assert.equal(me.body.whatsappUrl, "https://wa.me/919000000099?text=order");
    const catalog = await anon.get("/api/c/catalog");
    assert.equal(catalog.status, 401);
    assert.equal(catalog.body.error.code, "SESSION_EXPIRED");
  });

  it("catalog uses this customer's prices and never exposes Tally names", async () => {
    const { c } = await customerClient(t, s.customers.sunrise._id);
    const me = await c.get("/api/c/me");
    assert.equal(me.body.customer.displayName, "Sunrise Bakery");
    assert.equal(me.body.business.upiEnabled, true);
    const cat = await c.get("/api/c/catalog");
    const vanilla = cat.body.items.find((i: { id: string }) => i.id === s.items.vanilla._id);
    assert.equal(vanilla.unitPricePaise, 7000, "HoReCa price list price");
    assert.equal(vanilla.inclusivePaise, 7350);
    assert.doesNotMatch(cat.text, /Kulfi_Punjabi_60ml|tallyName/);
  });

  it("quote → submit: a tampered price is ignored, a changed price returns 409, retries are idempotent", async () => {
    const { c } = await customerClient(t, s.customers.sunrise._id);
    const lines = [
      { itemId: s.items.kulfi._id, qty: 10 },
      { itemId: s.items.fries._id, qty: 2 },
    ];
    const q = await c.post("/api/c/quote", { lines });
    assert.equal(q.status, 200);
    assert.equal(q.body.quote.ok, true);
    const grand = q.body.quote.totals.grandTotalPaise;
    const tampered = lines.map((l) => ({ ...l, finalPrice: 1, unitPricePaise: 1 }));
    const key = "key-tampered-0001";
    const placed = await c.post("/api/c/orders", {
      lines: tampered,
      fingerprint: q.body.quote.fingerprint,
      idempotencyKey: key,
      note: "Back door please",
    });
    assert.equal(placed.status, 201, placed.text);
    assert.equal(placed.body.order.totals.grandTotalPaise, grand, "server price, not the client's");
    assert.equal(placed.body.order.lines[0].unitPricePaise, 2500);
    const retry = await c.post("/api/c/orders", {
      lines,
      fingerprint: q.body.quote.fingerprint,
      idempotencyKey: key,
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.order.id, placed.body.order.id);
    // Price changes between quote and submit → 409 with the new quote.
    await t.ctx.col.items.updateOne({ _id: s.items.kulfi._id }, { $set: { basePricePaise: 2600 } });
    const changed = await c.post("/api/c/orders", {
      lines,
      fingerprint: q.body.quote.fingerprint,
      idempotencyKey: "key-changed-0002",
    });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error.code, "PRICE_CHANGED");
    assert.notEqual(changed.body.error.quote.fingerprint, q.body.quote.fingerprint);
    const ok = await c.post("/api/c/orders", {
      lines,
      fingerprint: changed.body.error.quote.fingerprint,
      idempotencyKey: "key-changed-0002",
    });
    assert.equal(ok.status, 201);
    await t.ctx.col.items.updateOne({ _id: s.items.kulfi._id }, { $set: { basePricePaise: 2500 } });
    // Unlimited orders: the legacy one-order lockout does not exist.
    const orders = await c.get("/api/c/orders");
    assert.ok(orders.body.orders.length >= 2);
  });

  it("invalid carts are explained (MOQ/step, out of stock, empty)", async () => {
    const { c } = await customerClient(t, s.customers.sunrise._id);
    const q = await c.post("/api/c/quote", {
      lines: [
        { itemId: s.items.kulfi._id, qty: 3 },
        { itemId: s.items.oos._id, qty: 1 },
      ],
    });
    assert.deepEqual(
      q.body.quote.issues.map((i: { code: string }) => i.code),
      ["NOT_MULTIPLE_OF_STEP", "OUT_OF_STOCK"],
    );
    const bad = await c.post("/api/c/orders", {
      lines: [{ itemId: s.items.oos._id, qty: 1 }],
      fingerprint: "x",
      idempotencyKey: "key-invalid-01",
    });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.code, "QUOTE_INVALID");
  });

  it("inter-state customers are charged IGST", async () => {
    const { c } = await customerClient(t, s.customers.mysore._id);
    const q = await c.post("/api/c/quote", { lines: [{ itemId: s.items.vanilla._id, qty: 4 }] });
    assert.equal(q.body.quote.interstate, true);
    assert.ok(q.body.quote.totals.igstPaise > 0);
    assert.equal(q.body.quote.totals.cgstPaise, 0);
  });

  it("customers see only their own orders; cancel only while placed; reorder re-prices", async () => {
    const { c } = await customerClient(t, s.customers.sunrise._id);
    const q = await c.post("/api/c/quote", { lines: [{ itemId: s.items.vanilla._id, qty: 2 }] });
    const placed = await c.post("/api/c/orders", {
      lines: [{ itemId: s.items.vanilla._id, qty: 2 }],
      fingerprint: q.body.quote.fingerprint,
      idempotencyKey: "key-cancel-0001",
    });
    const id = placed.body.order.id;
    const { c: other } = await customerClient(t, s.customers.mysore._id);
    assert.equal((await other.get(`/api/c/orders/${id}`)).status, 404);
    assert.equal((await other.post(`/api/c/orders/${id}/cancel`)).status, 404);
    const detail = await c.get(`/api/c/orders/${id}`);
    assert.equal(detail.body.order.statusLabel, "Waiting for approval");
    assert.equal(detail.body.order.canCancel, true);
    const reorder = await c.post(`/api/c/orders/${id}/reorder`);
    assert.equal(reorder.body.lines[0].qty, 2);
    assert.equal(reorder.body.quote.ok, true);
    const cancelled = await c.post(`/api/c/orders/${id}/cancel`, { reason: "Ordered twice" });
    assert.equal(cancelled.body.order.status, "cancelled");
    assert.equal((await c.post(`/api/c/orders/${id}/cancel`)).status, 409);
  });

  it("invoice views and the account page (balance, UPI, I've paid)", async () => {
    const { c } = await customerClient(t, s.customers.sunrise._id);
    const lines = [{ itemId: s.items.vanilla._id, qty: 10 }];
    const q = await c.post("/api/c/quote", { lines });
    const placed = await c.post("/api/c/orders", {
      lines,
      fingerprint: q.body.quote.fingerprint,
      idempotencyKey: "key-account-001",
    });
    const staff = await loginAs(t, "staff");
    const approved = await staff.post(`/api/admin/orders/${placed.body.order.id}/approve`);
    assert.equal(approved.status, 200);
    const inv = await c.get(`/api/c/orders/${placed.body.order.id}/invoice`);
    assert.equal(inv.status, 200);
    assert.match(inv.text, /Tax Invoice/);
    assert.match(inv.text, /Reverse charge/);
    assert.match(inv.text, /Rupees /);
    const pdf = await fetch(`${t.url}/api/c/orders/${placed.body.order.id}/invoice.pdf`, {
      headers: { cookie: `ta_c=${c.cookies.get("ta_c")}` },
    });
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
      "%PDF-",
    );
    const account = await c.get("/api/c/account");
    assert.equal(account.status, 200);
    assert.ok(account.body.balancePaise > 0);
    assert.match(
      account.body.payment.link,
      /^upi:\/\/pay\?pa=demofrozen%40okaxis&pn=Demo%20Frozen%20Foods&am=\d+\.\d{2}&cu=INR&tn=Balance$/,
    );
    assert.match(account.body.payment.qrDataUrl, /^data:image\/png;base64,/);
    const one = await c.get(`/api/c/payment-request?orderId=${placed.body.order.id}`);
    assert.match(one.body.note, /^TA\//);
    const paid = await c.post("/api/c/payments", {
      amountPaise: 5000,
      utr: "412345678901",
      orderIds: [placed.body.order.id],
    });
    assert.equal(paid.status, 201);
    assert.equal(paid.body.receipt.status, "pending");
    assert.equal(
      (await c.post("/api/c/payments", { amountPaise: 5000, utr: "412345678901" })).status,
      409,
    );
    assert.equal((await c.post("/api/c/payments", { amountPaise: 5000, utr: "no!" })).status, 400);
    const after = await c.get("/api/c/account");
    assert.equal(
      after.body.balancePaise,
      account.body.balancePaise,
      "a pending payment is never assumed",
    );
    assert.ok(after.body.receipts.some((r: { status: string }) => r.status === "pending"));
  });

  it("drafts from free-text links come back on exchange; logout ends the session", async () => {
    const { c, draft } = await customerClient(t, s.customers.sunrise._id, [
      { itemId: s.items.kulfi._id, qty: 24 },
    ]);
    assert.deepEqual(draft, [{ itemId: s.items.kulfi._id, qty: 24 }]);
    assert.equal((await c.post("/api/c/logout")).status, 200);
    assert.equal((await c.get("/api/c/catalog")).status, 401);
  });
});
