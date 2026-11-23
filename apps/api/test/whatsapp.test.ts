import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { SimulatorProvider } from "@tally/whatsapp";
import { computeSignature } from "@tally/whatsapp";
import { placeCustomerOrder } from "../src/services/orders.ts";
import { runReminders } from "../src/services/reminders.ts";
import { updateSettings } from "../src/services/settings.ts";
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

const TEMPLATES = Object.fromEntries(
  [
    "order_received",
    "order_approved",
    "order_changed",
    "order_rejected",
    "invoice_ready",
    "payment_reminder",
    "payment_received",
    "staff_alert",
  ].map((k) => [k, { name: k, language: "en" }]),
);

describe("WhatsApp: webhook, conversation, notifications", () => {
  let t: TestServer;
  let s: Seed;
  let sim: SimulatorProvider;
  const clock = new TestClock("2026-03-10T05:30:00Z"); // 11:00 IST
  const SUNRISE = "+919000000001";
  const STAFF = "+919000000098";

  before(async () => {
    t = await startTestServer({}, { clock });
    s = await seed(t.ctx);
    sim = t.ctx.simulator!;
    await updateSettings(t.ctx, SYSTEM, { whatsapp: { staffAlertNumbers: [STAFF] } });
  });
  after(() => t.close());

  async function deliver(req: ReturnType<SimulatorProvider["inbound"]>) {
    const res = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: req.headers as Record<string, string>,
      body: req.rawBody,
    });
    await t.ctx.events.idle();
    return res;
  }
  async function say(from: string, input: Parameters<SimulatorProvider["inbound"]>[1]) {
    const before = sim.outboundTo(from).length;
    const res = await deliver(sim.inbound(from, input));
    assert.equal(res.status, 200);
    return sim.outboundTo(from).slice(before);
  }

  it("GET handshake echoes the challenge only for the right verify token", async () => {
    const ok = await fetch(
      `${t.url}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${sim.verifyToken}&hub.challenge=4242`,
    );
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "4242");
    const bad = await fetch(
      `${t.url}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`,
    );
    assert.equal(bad.status, 403);
  });

  it("POST with a missing, wrong or tampered signature gets 403 and is not processed", async () => {
    const req = sim.inbound(SUNRISE, { text: "hi" });
    const before = sim.outboundTo(SUNRISE).length;
    const unsigned = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: req.rawBody,
    });
    assert.equal(unsigned.status, 403);
    const tampered = Buffer.from(req.rawBody.toString().replace('"hi"', '"order"'));
    const forged = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": req.headers["x-hub-signature-256"]!,
      },
      body: tampered,
    });
    assert.equal(forged.status, 403);
    const wrongSecret = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": computeSignature(req.rawBody, "other"),
      },
      body: req.rawBody,
    });
    assert.equal(wrongSecret.status, 403);
    await t.ctx.events.idle();
    assert.equal(sim.outboundTo(SUNRISE).length, before);
  });

  it("is idempotent on the WhatsApp message id", async () => {
    const req = sim.inbound(SUNRISE, { text: "hi" });
    const before = sim.outboundTo(SUNRISE).length;
    await deliver(req);
    await deliver(req);
    assert.equal(sim.outboundTo(SUNRISE).length, before + 1);
  });

  it("greeting → list menu; 'order' → CTA link; status, balance, help", async () => {
    const [menu] = await say(SUNRISE, { text: "Namaste" });
    assert.equal(menu?.kind, "list");
    assert.deepEqual(
      menu?.rows?.map((r) => r.id),
      ["menu:order", "menu:repeat", "menu:status", "menu:balance", "menu:help"],
    );
    const [link] = await say(SUNRISE, { text: "order" });
    assert.equal(link?.kind, "cta");
    assert.match(link?.url ?? "", /^http:\/\/localhost:5173\/o\/[A-Za-z0-9_-]{43}$/);
    const [viaMenu] = await say(SUNRISE, { replyId: "menu:order", title: "New order", list: true });
    assert.equal(viaMenu?.kind, "cta");
    const [none] = await say(SUNRISE, { replyId: "menu:status", title: "Order status" });
    assert.match(none?.text ?? "", /no orders yet/);
    const [bal] = await say(SUNRISE, { text: "hisab" });
    assert.match(bal?.text ?? "", /nothing to pay/);
    const staffBefore = sim.outboundTo(STAFF).length;
    const [help] = await say(SUNRISE, { text: "help" });
    assert.match(help?.text ?? "", /call you shortly/);
    await t.ctx.events.idle();
    const alerts = await t.ctx.col.notifications.find({ to: STAFF, event: "staff_help" }).toArray();
    assert.equal(alerts.length, 1);
    assert.equal(
      alerts[0]?.status,
      "not_sent",
      "staff number never wrote in and no template is configured yet",
    );
    assert.match(alerts[0]?.reason ?? "", /24-hour window/);
    assert.equal(sim.outboundTo(STAFF).length, staffBefore);
  });

  it("free text that looks like an order → 'I understood' + pre-filled cart link; nothing is placed", async () => {
    const orders = await t.ctx.col.orders.countDocuments();
    const [reply] = await say(SUNRISE, { text: "bhai 10 kulfi aur 2 fries bhej do, 3 biscuit" });
    assert.equal(reply?.kind, "cta");
    assert.match(
      reply?.text ?? "",
      /I understood:\n• 10 pieces Punjabi Kulfi 60 ml\n• 2 packets French Fries 2.5 kg/,
    );
    assert.match(reply?.text ?? "", /couldn't place: 3 biscuit/);
    assert.equal(await t.ctx.col.orders.countDocuments(), orders, "never auto-placed");
    const token = reply!.url!.split("/o/")[1]!.split("?")[0]!;
    const c = new Client(t.url);
    const ex = await c.post("/api/c/session", { token });
    assert.deepEqual(ex.body.draft, [
      { itemId: s.items.kulfi._id, qty: 10 },
      { itemId: s.items.fries._id, qty: 2 },
    ]);
    const [unknown] = await say(SUNRISE, { text: "what is the weather" });
    assert.equal(unknown?.kind, "list");
    assert.match(unknown?.text ?? "", /didn't get that/);
  });

  it("repeat last order: summary at today's prices → Place order (double tap places once) → Change", async () => {
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.kulfi._id, qty: 6 }],
      source: "web",
    });
    await t.ctx.events.idle();
    const [offer] = await say(SUNRISE, { text: "repeat" });
    assert.equal(offer?.kind, "buttons", offer?.text);
    assert.match(offer?.text ?? "", /6 pieces Punjabi Kulfi/);
    assert.deepEqual(
      offer?.buttons?.map((b) => b.id),
      ["repeat:place", "repeat:change"],
    );
    const before = await t.ctx.col.orders.countDocuments({ source: "whatsapp" });
    const placed = await say(SUNRISE, { replyId: "repeat:place", title: "Place order" });
    assert.ok(
      placed.some((m) => /Done! Order #\d+ placed/.test(m.text)),
      JSON.stringify(placed.map((m) => m.text)),
    );
    const [again] = await say(SUNRISE, { replyId: "repeat:place", title: "Place order" });
    assert.match(again?.text ?? "", /expired/);
    assert.equal(await t.ctx.col.orders.countDocuments({ source: "whatsapp" }), before + 1);
    await say(SUNRISE, { text: "repeat" });
    clock.advance(31 * 60_000);
    const [late] = await say(SUNRISE, { replyId: "repeat:place", title: "Place order" });
    assert.match(late?.text ?? "", /expired/);
    await say(SUNRISE, { text: "repeat" });
    const [change] = await say(SUNRISE, { replyId: "repeat:change", title: "Change" });
    assert.equal(change?.kind, "cta");
    const [status] = await say(SUNRISE, { text: "status" });
    assert.match(status?.text ?? "", /#\d+ · Waiting for approval · ₹/);
    assert.match(status?.url ?? "", /\?next=%2Forders$/);
  });

  it("unregistered numbers become pending registrations and staff are told", async () => {
    const stranger = "+919000000077";
    const [first] = await say(stranger, { text: "hello I want to order" });
    assert.match(first?.text ?? "", /isn't registered/);
    const [second] = await say(stranger, { text: "hello?" });
    assert.match(second?.text ?? "", /already told/);
    const regs = await t.ctx.col.registrations.find({ phone: stranger }).toArray();
    assert.equal(regs.length, 1);
    assert.equal(regs[0]?.firstMessage, "hello I want to order");
    assert.equal(await t.ctx.col.notifications.countDocuments({ event: "staff_registration" }), 1);
  });

  it("voice notes and unsupported messages get a friendly nudge", async () => {
    const [voice] = await say(SUNRISE, { audio: true });
    assert.match(voice?.text ?? "", /can't listen to voice notes/);
    const [image] = await say(SUNRISE, { image: true });
    assert.match(image?.text ?? "", /only read text/);
  });

  it("order notifications: received → approved + invoice document (public signed PDF link)", async () => {
    await updateSettings(t.ctx, SYSTEM, { whatsapp: { templates: TEMPLATES } });
    await say(SUNRISE, { text: "hi" }); // keep the 24 h window open
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.vanilla._id, qty: 3 }],
      source: "web",
      contactPhone: SUNRISE,
    });
    await t.ctx.events.idle();
    const received = await t.ctx.col.notifications.findOne({
      orderId: order._id,
      event: "order_received",
    });
    assert.equal(received?.status, "sent");
    assert.equal(received?.mode, "free");
    const staffAlert = await t.ctx.col.notifications.findOne({
      to: STAFF,
      event: "staff_new_order",
      summary: { $regex: `#${order.number}` },
    });
    assert.equal(staffAlert?.mode, "template", "staff number is outside the window → template");
    const staff = await loginAs(t, "staff");
    await staff.post(`/api/admin/orders/${order._id}/approve`);
    await t.ctx.events.idle();
    const doc = sim
      .outboundTo(SUNRISE)
      .filter((m) => m.kind === "document")
      .at(-1);
    assert.match(doc?.document?.filename ?? "", /^TA-\d\d-\d\d-\d{4}\.pdf$/);
    const pdf = await fetch(doc!.document!.link!.replace("http://localhost:5173", t.url));
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    const expired = await fetch(`${t.url}/api/public/invoice/garbage.token`);
    assert.equal(expired.status, 404);
    const detail = await staff.get(`/api/admin/orders/${order._id}`);
    assert.ok(
      detail.body.timeline.some((e: { title: string }) =>
        e.title.startsWith("WhatsApp order approved: sent"),
      ),
    );
    const sent = await staff.post(`/api/admin/orders/${order._id}/send-invoice`);
    assert.equal(sent.body.whatsapp.status, "sent");
  });

  it("outside the 24 h window: template if configured, otherwise 'not sent' with the reason; re-engagement falls back", async () => {
    clock.advance(25 * 3600_000);
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.vanilla._id, qty: 2 }],
      source: "web",
      contactPhone: SUNRISE,
    });
    await t.ctx.events.idle();
    const viaTemplate = await t.ctx.col.notifications.findOne({
      orderId: order._id,
      event: "order_received",
    });
    assert.equal(viaTemplate?.mode, "template");
    assert.equal(viaTemplate?.status, "sent");
    const staff = await loginAs(t, "staff");
    await staff
      .post(`/api/admin/orders/${order._id}/fulfilment`, { state: "packed" })
      .catch(() => undefined);
    await staff.post(`/api/admin/orders/${order._id}/approve`);
    await staff.post(`/api/admin/orders/${order._id}/fulfilment`, { state: "dispatched" });
    await t.ctx.events.idle();
    const dispatched = await t.ctx.col.notifications.findOne({
      orderId: order._id,
      event: "order_dispatched",
    });
    assert.equal(dispatched?.status, "not_sent");
    assert.match(dispatched?.reason ?? "", /no approved template/);
    // Inside the window Meta can still demand re-engagement: fall back to the template.
    await say(SUNRISE, { text: "hi" });
    t.ctx.col.waContacts.updateOne({ _id: SUNRISE }, { $set: { lastInboundAt: clock.now() } });
    sim.failNext(131047);
    const { order: o2 } = await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.vanilla._id, qty: 1 }],
      source: "web",
      contactPhone: SUNRISE,
    });
    await t.ctx.events.idle();
    const fallback = await t.ctx.col.notifications.findOne({
      orderId: o2._id,
      event: "order_received",
    });
    assert.equal(fallback?.mode, "template");
  });

  it("delivery statuses update the timeline; failures carry a readable reason", async () => {
    const n = await t.ctx.col.notifications.findOne({ status: "sent", mode: "free", to: SUNRISE });
    assert.ok(n?.providerMessageId);
    const owner = await loginAs(t, "owner");
    await owner.post("/api/admin/simulator/status", {
      messageId: n!.providerMessageId,
      status: "read",
    });
    assert.equal((await t.ctx.col.notifications.findOne({ _id: n!._id }))?.status, "read");
    await deliver(sim.status(n!.providerMessageId!, "delivered"));
    assert.equal(
      (await t.ctx.col.notifications.findOne({ _id: n!._id }))?.status,
      "read",
      "out-of-order statuses don't go backwards",
    );
    await owner.post("/api/admin/simulator/status", {
      messageId: n!.providerMessageId,
      status: "failed",
    });
    const failed = await t.ctx.col.notifications.findOne({ _id: n!._id });
    assert.equal(failed?.status, "failed");
    assert.match(failed?.reason ?? "", /undeliverable/);
  });

  it("STOP opts out of notifications and reminders; START turns them back on", async () => {
    const [stop] = await say(SUNRISE, { text: "STOP" });
    assert.match(stop?.text ?? "", /won't get updates/);
    assert.equal(
      (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))?.optedOut,
      true,
    );
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.vanilla._id, qty: 1 }],
      source: "web",
    });
    await t.ctx.events.idle();
    const n = await t.ctx.col.notifications.findOne({
      orderId: order._id,
      event: "order_received",
    });
    assert.match(n?.reason ?? "", /opted out/);
    const [start] = await say(SUNRISE, { text: "start" });
    assert.match(start?.text ?? "", /back on/);
    assert.equal(
      (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))?.optedOut,
      false,
    );
  });

  it("payment reminders: enabled flag, quiet hours, frequency cap, opt-out; staff can send one", async () => {
    await updateSettings(t.ctx, SYSTEM, { collections: { reminders: { enabled: false } } });
    assert.equal(await runReminders(t.ctx), 0);
    await updateSettings(t.ctx, SYSTEM, {
      collections: { reminders: { enabled: true, minDaysBetween: 7 } },
    });
    clock.set("2026-03-20T16:00:00Z"); // 21:30 IST: quiet hours
    assert.equal(await runReminders(t.ctx), 0);
    clock.set("2026-03-21T05:00:00Z"); // 10:30 IST
    const first = await runReminders(t.ctx);
    assert.ok(first >= 1, "Corner Kirana's opening balance is overdue");
    const reminder = await t.ctx.col.notifications.findOne({
      customerId: s.customers.corner._id,
      event: "payment_reminder",
    });
    assert.equal(reminder?.mode, "template");
    assert.match(reminder?.summary ?? "", /\?next=%2Faccount/);
    assert.equal(await runReminders(t.ctx), 0, "capped at one per 7 days");
    clock.advance(8 * 86_400_000);
    await t.ctx.col.customers.updateOne(
      { _id: s.customers.corner._id },
      { $set: { optedOut: true } },
    );
    const countCorner = () =>
      t.ctx.col.notifications.countDocuments({
        customerId: s.customers.corner._id,
        event: "payment_reminder",
      });
    const cornerBefore = await countCorner();
    await runReminders(t.ctx);
    assert.equal(await countCorner(), cornerBefore, "opted out");
    await t.ctx.col.customers.updateOne(
      { _id: s.customers.corner._id },
      { $set: { optedOut: false } },
    );
    const salesman = await loginAs(t, "salesman");
    assert.equal(
      (await salesman.post(`/api/admin/customers/${s.customers.corner._id}/reminder`)).status,
      403,
    );
    const staff = await loginAs(t, "staff");
    const manual = await staff.post(`/api/admin/customers/${s.customers.corner._id}/reminder`);
    assert.equal(manual.body.whatsapp.status, "sent");
    const nothing = await staff.post(`/api/admin/customers/${s.customers.mysore._id}/reminder`);
    assert.equal(nothing.body.whatsapp, null, "nothing to remind about");
  });

  it("staff can send an order link over WhatsApp", async () => {
    const staff = await loginAs(t, "staff");
    const r = await staff.post(`/api/admin/customers/${s.customers.corner._id}/send-link`);
    assert.match(r.body.url, /\/o\//);
    assert.equal(
      r.body.whatsapp.status,
      "not_sent",
      "outside the window there is no template for links",
    );
  });

  it("admin simulator drives the real webhook path", async () => {
    const owner = await loginAs(t, "owner");
    const r = await owner.post("/api/admin/simulator/send", { from: "9000000002", text: "hi" });
    assert.equal(r.status, 200);
    const last = r.body.conversation.at(-1);
    assert.equal(last.direction, "out");
    assert.equal(last.kind, "list");
    const voice = await owner.post("/api/admin/simulator/send", {
      from: "9000000002",
      audio: true,
    });
    assert.match(voice.body.conversation.at(-1).text, /voice notes/);
    const reply = await owner.post("/api/admin/simulator/send", {
      from: "9000000002",
      replyId: "menu:balance",
      title: "My balance",
    });
    assert.ok(reply.body.conversation.length >= 4);
    const view = await owner.get("/api/admin/simulator?phone=9000000002");
    assert.ok(view.body.phones.includes("+919000000002"));
    assert.ok(view.body.conversation.length >= 4);
    const salesman = await loginAs(t, "salesman");
    assert.equal((await salesman.get("/api/admin/simulator")).status, 403);
  });
});

describe("WhatsApp disabled", () => {
  let t: TestServer;
  before(async () => {
    t = await startTestServer({ WHATSAPP_PROVIDER: "disabled" });
    await seed(t.ctx);
  });
  after(() => t.close());
  it("refuses webhooks, hides the simulator, records messages as not sent", async () => {
    assert.equal(
      (await fetch(`${t.url}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x`)).status,
      403,
    );
    const owner = await loginAs(t, "owner");
    assert.equal((await owner.get("/api/admin/simulator")).status, 404);
    const staff = await loginAs(t, "staff");
    const r = await staff.post(
      `/api/admin/customers/${(await t.ctx.col.customers.findOne({}))!._id}/send-link`,
    );
    assert.equal(r.body.whatsapp.status, "not_sent");
  });
});
