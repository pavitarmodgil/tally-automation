/**
 * The product's main promise, end to end, on every `npm run check`:
 * signed WhatsApp webhook → order link → customer session → quote → order →
 * staff approval → Tally Bridge over HTTP → voucher in (fake) TallyPrime →
 * receipt → receipt voucher → customer balance. Plus the crash-after-accept case.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { HttpBridgeApi, runOnce } from "@tally/bridge";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import type { SimOutbound } from "@tally/whatsapp";
import { rotateBridgeKey } from "../../apps/api/src/services/sync.ts";
import { importView, requestImport } from "../../apps/api/src/services/tally-import.ts";
import {
  Client,
  TestClock,
  startTestServer,
  type TestServer,
} from "../../apps/api/test/helpers.ts";
import { DEMO_USERS, demoTallyMasters, seedDemo } from "../seed-demo.ts";

const CUSTOMER_PHONE = "+919000000001"; // Sunrise Bakery, intra-state (CGST + SGST)

describe("end to end: WhatsApp → order → Tally → receipt", () => {
  let tally: FakeTally;
  let t: TestServer;
  let staff: Client;
  let bridge: () => ReturnType<typeof runOnce>;
  const clock = new TestClock(new Date().toISOString());

  const job = (refId: string) => t.ctx.col.syncJobs.findOne({ refId });
  const queued = () => t.ctx.col.syncJobs.countDocuments({ state: "queued" });

  before(async () => {
    tally = await startFakeTally();
    t = await startTestServer({ ACCOUNTING_MODE: "tally", TALLY_TRANSPORT: "bridge" }, { clock });
    const seeded = await seedDemo(t.ctx);
    Object.assign(
      tally.masters,
      demoTallyMasters(seeded.ledgerNames, Object.values(seeded.customers)),
    );
    const key = await rotateBridgeKey(t.ctx, { kind: "system", id: "e2e", name: "E2E" });
    const api = new HttpBridgeApi(t.url, key);
    bridge = () => runOnce({ api, tallyUrl: tally.url, timeoutMs: 2_000 });
    // The demo seed leaves vouchers queued; post them first so the flow below starts clean.
    while ((await queued()) > 0) await bridge();
    const desk = DEMO_USERS.find((u) => u.username === "desk")!;
    staff = new Client(t.url);
    const login = await staff.post("/api/admin/login", {
      username: desk.username,
      password: desk.password,
    });
    assert.equal(login.status, 200, login.text);
  });

  after(async () => {
    await t?.close();
    await tally?.close();
  });

  /** Customer side: WhatsApp text → link → session. Returns the client and its draft cart. */
  async function customerFromWhatsApp(text: string) {
    const sim = t.ctx.simulator!;
    const before = sim.conversation(CUSTOMER_PHONE).length;
    const wr = sim.inbound(CUSTOMER_PHONE, { text });
    // The real webhook URL, with the raw body and Meta's signature header.
    const res = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": String(wr.headers["x-hub-signature-256"]),
      },
      body: wr.rawBody,
    });
    assert.equal(res.status, 200);
    await t.ctx.events.idle();
    const replies = sim.conversation(CUSTOMER_PHONE).slice(before);
    const reply = replies.find((m): m is SimOutbound => m.direction === "out" && Boolean(m.url));
    assert.ok(reply, `bot replied with a link: ${JSON.stringify(replies)}`);
    assert.match(reply.text, /I understood/);
    const customer = new Client(t.url);
    const token = new URL(reply.url!).pathname.split("/o/")[1];
    const ex = await customer.post("/api/c/session", { token });
    assert.equal(ex.status, 200, ex.text);
    const draft = (ex.body as { draft: Array<{ itemId: string; qty: number }> }).draft;
    return { customer, draft };
  }

  async function place(customer: Client, lines: Array<{ itemId: string; qty: number }>) {
    const q = await customer.post("/api/c/quote", { lines });
    assert.equal(q.status, 200, q.text);
    const quote = (
      q.body as { quote: { fingerprint: string; totals: { grandTotalPaise: number } } }
    ).quote;
    const key = `e2e-${Date.now()}-${Math.random()}`;
    const first = await customer.post("/api/c/orders", {
      lines,
      fingerprint: quote.fingerprint,
      idempotencyKey: key,
    });
    assert.equal(first.status, 201, first.text);
    // A double tap with the same key places nothing new.
    const again = await customer.post("/api/c/orders", {
      lines,
      fingerprint: quote.fingerprint,
      idempotencyKey: key,
    });
    const id = (first.body as { order: { id: string } }).order.id;
    assert.equal((again.body as { order: { id: string } }).order.id, id);
    return { id, totalPaise: quote.totals.grandTotalPaise };
  }

  it("runs the whole loop and leaves the customer's balance right", async () => {
    const { customer, draft } = await customerFromWhatsApp("10 kulfi 2 fries");
    assert.equal(draft.length, 2, "kulfi and fries were understood");

    const balanceBefore = ((await customer.get("/api/c/account")).body as { balancePaise: number })
      .balancePaise;
    const order = await place(customer, draft);

    // Staff approve: gapless invoice number, sync job queued.
    const approved = await staff.post(`/api/admin/orders/${order.id}/approve`);
    assert.equal(approved.status, 200, approved.text);
    const invoiceNumber = (approved.body as { order: { invoiceNumber: string } }).order
      .invoiceNumber;
    assert.match(invoiceNumber, /^DF\/\d{2}-\d{2}\/\d{4}$/);
    assert.equal((await job(order.id))?.state, "queued");

    // The bridge claims it over HTTP and posts it to Tally.
    const round = await bridge();
    assert.equal(round.tallyReachable, true);
    assert.equal((await job(order.id))?.state, "synced");
    const vouchers = tally.vouchers.filter((v) => v.number === invoiceNumber);
    assert.equal(vouchers.length, 1);
    assert.equal(vouchers[0]!.type, "Sales");
    assert.equal(vouchers[0]!.party, "Sunrise Bakery");

    // The customer sees it as an invoice on their account.
    const mid = (await customer.get("/api/c/account")).body as { balancePaise: number };
    assert.equal(mid.balancePaise, balanceBefore + order.totalPaise);

    // Staff record a UPI receipt for part of it; it syncs as a Receipt voucher.
    const paid = Math.floor(order.totalPaise / 2);
    const receipt = await staff.post("/api/admin/receipts", {
      customerId: (await t.ctx.col.customers.findOne({ phones: CUSTOMER_PHONE }))!._id,
      amountPaise: paid,
      mode: "upi",
      reference: "UTR-E2E-1",
    });
    assert.equal(receipt.status, 201, receipt.text);
    const receiptId = (receipt.body as { receipt: { id: string; number: string } }).receipt.id;
    await bridge();
    assert.equal((await job(receiptId))?.state, "synced");
    assert.equal(
      tally.vouchers.filter((v) => v.type === "Receipt" && v.party === "Sunrise Bakery").length >=
        1,
      true,
    );

    const end = (await customer.get("/api/c/account")).body as { balancePaise: number };
    assert.equal(end.balancePaise, balanceBefore + order.totalPaise - paid);
  });

  it("crash after Tally accepted: the voucher is checked, not posted twice", async () => {
    const { customer, draft } = await customerFromWhatsApp("30 kulfi");
    const order = await place(customer, draft);
    const approved = await staff.post(`/api/admin/orders/${order.id}/approve`);
    const invoiceNumber = (approved.body as { order: { invoiceNumber: string } }).order
      .invoiceNumber;

    // Tally creates the voucher, then the connection drops before the answer.
    tally.setMode("crash-after-accept");
    await bridge();
    tally.setMode("normal");
    assert.equal((await job(order.id))?.state, "unknown");
    assert.equal(tally.vouchers.filter((v) => v.number === invoiceNumber).length, 1);

    // After the retry backoff, the next round asks Tally whether it exists before posting.
    clock.advance(10 * 60_000);
    await bridge();
    assert.equal((await job(order.id))?.state, "synced");
    assert.equal(
      tally.vouchers.filter((v) => v.number === invoiceNumber).length,
      1,
      "exactly one voucher in Tally",
    );
  });

  it("import from Tally over the bridge shows the demo company's differences", async () => {
    await requestImport(t.ctx, { kind: "system", id: "e2e", name: "E2E" });
    await bridge();
    const v = await importView(t.ctx);
    assert.equal(v.waiting, false);
    const rows = (s: typeof v.items) => s.rows.map((r) => `${r.status}:${r.name}`);
    assert.deepEqual(rows(v.items), [
      "changed:GreenPeas_1Kg",
      "new:Kulfi_KesarPista_60ml",
      "new:VegBurgerPatty_1Kg",
    ]);
    assert.deepEqual(rows(v.customers), [
      "changed:Sunrise Bakery",
      "new:Corner Kirana",
      "new:Kaveri Restaurant",
      "new:Shree Sai Caterers",
    ]);
    assert.deepEqual(v.customers.missing, ["Corner Kirana Stores"]);
    const corner = v.customers.rows.find((r) => r.name === "Corner Kirana");
    assert.equal(corner?.similarTo, "Corner Kirana Stores");
    assert.equal(v.customers.same, 4);
  });
});
