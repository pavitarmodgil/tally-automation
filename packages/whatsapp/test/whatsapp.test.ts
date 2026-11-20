import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DisabledProvider,
  MetaCloudProvider,
  SimulatorProvider,
  WhatsAppValidationError,
  computeSignature,
  describeGraphError,
  parseMetaWebhook,
  verifyHandshake,
  verifySignature,
  type WebhookRequest,
} from "../src/index.ts";

const SECRET = "app-secret";

function metaBody(messages: unknown[], statuses: unknown[] = []) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              contacts: [{ wa_id: "919000000001", profile: { name: "Sunrise" } }],
              messages,
              statuses,
            },
          },
        ],
      },
    ],
  };
}

describe("webhook signature (X-Hub-Signature-256)", () => {
  const raw = Buffer.from(JSON.stringify(metaBody([])));
  it("accepts a valid signature", () => {
    assert.equal(verifySignature(raw, computeSignature(raw, SECRET), SECRET), true);
  });
  it("rejects a tampered body", () => {
    const sig = computeSignature(raw, SECRET);
    const tampered = Buffer.from(raw.toString().replace("waba", "wabb"));
    assert.equal(verifySignature(tampered, sig, SECRET), false);
  });
  it("rejects the wrong secret, a missing header and a malformed header", () => {
    assert.equal(verifySignature(raw, computeSignature(raw, "other"), SECRET), false);
    assert.equal(verifySignature(raw, undefined, SECRET), false);
    assert.equal(verifySignature(raw, "md5=abc", SECRET), false);
    assert.equal(verifySignature(raw, "sha256=short", SECRET), false);
  });
});

describe("verify handshake", () => {
  it("echoes the challenge only for the right token", () => {
    assert.deepEqual(
      verifyHandshake(
        { "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "123" },
        "tok",
      ),
      {
        ok: true,
        challenge: "123",
      },
    );
    assert.deepEqual(
      verifyHandshake({ "hub.mode": "subscribe", "hub.verify_token": "nope" }, "tok"),
      {
        ok: false,
        status: 403,
        reason: "verify token mismatch",
      },
    );
    assert.equal(verifyHandshake({ "hub.mode": "unsubscribe" }, "tok").ok, false);
    const noChallenge = verifyHandshake(
      { "hub.mode": "subscribe", "hub.verify_token": "tok" },
      "tok",
    );
    assert.deepEqual(noChallenge, { ok: true, challenge: "" });
  });
});

describe("inbound parsing", () => {
  it("text, button reply, list reply, template button, audio, other", () => {
    const events = parseMetaWebhook(
      metaBody([
        {
          from: "919000000001",
          id: "m1",
          timestamp: "1767225600",
          type: "text",
          text: { body: "10 kulfi" },
        },
        {
          from: "919000000001",
          id: "m2",
          timestamp: "1767225601",
          type: "interactive",
          interactive: {
            type: "button_reply",
            button_reply: { id: "menu:order", title: "New order" },
          },
        },
        {
          from: "919000000001",
          id: "m3",
          timestamp: "x",
          type: "interactive",
          interactive: {
            type: "list_reply",
            list_reply: { id: "menu:status", title: "Order status" },
          },
        },
        {
          from: "919000000001",
          id: "m4",
          type: "button",
          button: { payload: "STOP", text: "Stop" },
        },
        {
          from: "919000000001",
          id: "m5",
          type: "audio",
          audio: { id: "media1", mime_type: "audio/ogg", voice: true },
        },
        { from: "919000000001", id: "m6", type: "image", image: { id: "img" } },
        { from: "919000000001", id: "m7", type: "interactive", interactive: { type: "nfm_reply" } },
        { from: "919000000001", id: "m8", type: "audio", audio: {} },
        { from: "not-a-phone", id: "m9", type: "text", text: { body: "x" } },
        { from: "919000000001", type: "text", text: { body: "no id" } },
        { from: "919000000001", id: "m10", type: "text" },
        { from: "919000000001", id: "m11" },
      ]),
    );
    assert.deepEqual(
      events.map((e) => (e.kind === "message" ? [e.id, e.type] : [e.messageId, e.status])),
      [
        ["m1", "text"],
        ["m2", "reply"],
        ["m3", "reply"],
        ["m4", "reply"],
        ["m5", "audio"],
        ["m6", "other"],
        ["m7", "other"],
        ["m10", "text"],
        ["m11", "other"],
      ],
    );
    const first = events[0];
    assert.ok(first?.kind === "message" && first.type === "text");
    assert.equal(first.from, "+919000000001");
    assert.equal(first.profileName, "Sunrise");
    assert.equal(first.text, "10 kulfi");
    assert.equal(first.timestamp.toISOString(), "2026-01-01T00:00:00.000Z");
    const reply = events[3];
    assert.ok(reply?.kind === "message" && reply.type === "reply");
    assert.equal(reply.replyId, "STOP");
  });
  it("delivery statuses, including failures with readable reasons", () => {
    const events = parseMetaWebhook(
      metaBody(
        [],
        [
          { id: "w1", status: "delivered", timestamp: "1767225600", recipient_id: "919000000001" },
          {
            id: "w2",
            status: "failed",
            recipient_id: "919000000001",
            errors: [{ code: 131047, title: "Re-engagement message" }],
          },
          { id: "w3", status: "deleted" },
          { status: "read" },
          { id: "w4", status: "read", recipient_id: "x", errors: [{}] },
        ],
      ),
    );
    assert.equal(events.length, 3);
    const failed = events[1];
    assert.ok(failed?.kind === "status");
    assert.equal(failed.status, "failed");
    assert.match(failed.error?.reason ?? "", /24 hours/);
    const odd = events[2];
    assert.ok(odd?.kind === "status");
    assert.equal(odd.recipient, "x");
    assert.equal(odd.error?.code, 0);
  });
  it("ignores other objects and fields, never throws", () => {
    assert.deepEqual(parseMetaWebhook(null), []);
    assert.deepEqual(parseMetaWebhook({ object: "page" }), []);
    assert.deepEqual(
      parseMetaWebhook({
        object: "whatsapp_business_account",
        entry: [{ changes: [{ field: "account_update", value: {} }, { field: "messages" }] }, {}],
      }),
      [],
    );
  });
});

describe("graph error mapping", () => {
  for (const code of [
    131047, 131026, 131030, 131021, 131051, 131048, 131056, 130429, 131053, 132000, 132001, 132015,
    131042, 131031, 368, 190, 10, 100, 999,
  ]) {
    it(`code ${code}`, () => assert.match(describeGraphError(code, "detail"), /^Not sent: /));
  }
});

type Call = { url: string; init?: RequestInit };

function fakeFetch(responses: Array<{ status: number; body: unknown } | Error>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return new Response(typeof next.body === "string" ? next.body : JSON.stringify(next.body), {
      status: next.status,
    });
  }) as typeof fetch;
  return { fn, calls };
}

describe("MetaCloudProvider", () => {
  const cfg = {
    graphVersion: "v26.0",
    phoneNumberId: "123",
    accessToken: "tok",
    appSecret: SECRET,
    verifyToken: "vt",
  };

  it("sends every message type with the documented payload", async () => {
    const ok = { status: 200, body: { messages: [{ id: "wamid.1" }] } };
    const { fn, calls } = fakeFetch([ok, ok, ok, ok, ok, ok, ok]);
    const p = new MetaCloudProvider({ ...cfg, fetch: fn });
    const to = "+919000000001";
    assert.deepEqual(await p.sendText(to, "hi"), { ok: true, messageId: "wamid.1" });
    await p.sendButtons(to, "Pick", [{ id: "a", title: "A" }]);
    await p.sendList(to, "Menu", "Open menu", [
      { title: "Main", rows: [{ id: "r", title: "Row", description: "d" }] },
      { rows: [{ id: "r2", title: "Row 2" }] },
    ]);
    await p.sendCtaUrl(to, "Order here", "Open order form now please", "https://x.test/o/abc");
    await p.sendTemplate(to, "order_approved", "en", ["#1042", "₹3,006"]);
    await p.sendTemplate(to, "hello", "en", []);
    await p.sendDocument(to, {
      link: "https://x.test/i.pdf",
      filename: "TA-25-26-0007.pdf",
      caption: "Invoice",
    });
    assert.equal(calls[0]?.url, "https://graph.facebook.com/v26.0/123/messages");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer tok");
    const bodies = calls.map((c) => JSON.parse(String(c.init?.body)));
    assert.deepEqual(bodies[0], {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919000000001",
      type: "text",
      text: { body: "hi", preview_url: false },
    });
    assert.equal(bodies[1].interactive.action.buttons[0].reply.id, "a");
    assert.equal(bodies[2].interactive.action.sections[1].title, undefined);
    assert.equal(bodies[3].interactive.action.parameters.display_text.length, 20);
    assert.deepEqual(bodies[4].template.components[0].parameters[1], {
      type: "text",
      text: "₹3,006",
    });
    assert.deepEqual(bodies[5].template.components, []);
    assert.deepEqual(bodies[6].document, {
      filename: "TA-25-26-0007.pdf",
      link: "https://x.test/i.pdf",
      caption: "Invoice",
    });
  });

  it("maps API errors, server errors, junk bodies and network failures", async () => {
    const { fn } = fakeFetch([
      { status: 400, body: { error: { code: 131047, message: "Re-engagement message" } } },
      { status: 503, body: "<html>" },
      new TypeError("fetch failed"),
      { status: 400, body: { error: { code: 130429 } } },
    ]);
    const p = new MetaCloudProvider({ ...cfg, fetch: fn });
    const a = await p.sendText("+919000000001", "x");
    assert.equal(a.ok, false);
    assert.ok(!a.ok && a.reengagementRequired && !a.retryable && a.code === 131047);
    const b = await p.sendText("+919000000001", "x");
    assert.ok(!b.ok && b.retryable && b.code === 503);
    const c = await p.sendText("+919000000001", "x");
    assert.ok(!c.ok && c.retryable && /could not reach/.test(c.reason));
    const d = await p.sendDocument("+919000000001", { mediaId: "m", filename: "f.pdf" });
    assert.ok(!d.ok && d.retryable);
  });

  it("validates interactive limits before calling Meta", async () => {
    const p = new MetaCloudProvider({ ...cfg, fetch: fakeFetch([]).fn });
    await assert.rejects(() => p.sendButtons("+919000000001", "x", []), WhatsAppValidationError);
    await assert.rejects(
      () => p.sendButtons("+919000000001", "x", [{ id: "1", title: "a".repeat(21) }]),
      WhatsAppValidationError,
    );
    await assert.rejects(
      () => p.sendButtons("+919000000001", "x", [{ id: "x".repeat(257), title: "a" }]),
      WhatsAppValidationError,
    );
    await assert.rejects(() => p.sendList("+919000000001", "x", "b", []), WhatsAppValidationError);
    await assert.rejects(
      () => p.sendList("+919000000001", "x", "b".repeat(21), [{ rows: [{ id: "1", title: "a" }] }]),
      WhatsAppValidationError,
    );
    await assert.rejects(
      () => p.sendList("+919000000001", "x", "b", [{ rows: [{ id: "1", title: "a".repeat(25) }] }]),
      WhatsAppValidationError,
    );
    await assert.rejects(
      () =>
        p.sendList("+919000000001", "x", "b", [
          { rows: [{ id: "1", title: "a", description: "d".repeat(73) }] },
        ]),
      WhatsAppValidationError,
    );
  });

  it("verifies webhooks and parses inbound requests", () => {
    const p = new MetaCloudProvider(cfg);
    const raw = Buffer.from(
      JSON.stringify(
        metaBody([{ from: "919000000001", id: "m1", type: "text", text: { body: "hi" } }]),
      ),
    );
    const req: WebhookRequest = {
      method: "POST",
      query: {},
      headers: { "x-hub-signature-256": computeSignature(raw, SECRET) },
      rawBody: raw,
    };
    assert.deepEqual(p.verifyWebhook(req), { ok: true });
    assert.equal(p.verifyWebhook({ ...req, headers: {} }).ok, false);
    assert.equal(
      p.verifyWebhook({
        method: "GET",
        query: { "hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "c" },
        headers: {},
        rawBody: Buffer.alloc(0),
      }).ok,
      true,
    );
    assert.equal(p.parseInbound(req).length, 1);
    assert.deepEqual(p.parseInbound({ ...req, rawBody: Buffer.from("{bad") }), []);
  });

  it("downloads media in two steps and returns null on any failure", async () => {
    const good = fakeFetch([
      { status: 200, body: { url: "https://lookaside.test/m", mime_type: "audio/ogg" } },
      { status: 200, body: "OGGDATA" },
    ]);
    const p = new MetaCloudProvider({ ...cfg, fetch: good.fn });
    const media = await p.downloadMedia("media1");
    assert.equal(media?.mimeType, "audio/ogg");
    assert.equal(good.calls[1]?.url, "https://lookaside.test/m");
    for (const responses of [
      [{ status: 404, body: {} }],
      [{ status: 200, body: {} }],
      [
        { status: 200, body: { url: "u" } },
        { status: 500, body: "" },
      ],
      [new Error("down")],
    ]) {
      const p2 = new MetaCloudProvider({ ...cfg, fetch: fakeFetch(responses as never).fn });
      assert.equal(await p2.downloadMedia("x"), null);
    }
    const noMime = new MetaCloudProvider({
      ...cfg,
      fetch: fakeFetch([
        { status: 200, body: { url: "u" } },
        { status: 200, body: "x" },
      ]).fn,
    });
    assert.equal((await noMime.downloadMedia("x"))?.mimeType, "application/octet-stream");
  });
});

describe("SimulatorProvider", () => {
  it("round-trips signed Meta-shaped inbound messages through the real parser", () => {
    const sim = new SimulatorProvider();
    for (const input of [
      { text: "order" },
      { replyId: "menu:order", title: "New order" },
      { replyId: "x", title: "List", list: true },
      { audio: true as const },
      { image: true as const },
    ]) {
      const req = sim.inbound("+919000000001", input);
      assert.deepEqual(sim.verifyWebhook(req), { ok: true });
      const [event] = sim.parseInbound(req);
      assert.equal(event?.kind, "message");
    }
    assert.equal(sim.conversation("+919000000001").length, 5);
    assert.deepEqual(
      sim.parseInbound({ method: "POST", query: {}, headers: {}, rawBody: Buffer.from("nope") }),
      [],
    );
    assert.equal(
      sim.verifyWebhook({ method: "POST", query: {}, headers: {}, rawBody: Buffer.from("x") }).ok,
      false,
    );
    assert.equal(
      sim.verifyWebhook({
        method: "GET",
        query: {
          "hub.mode": "subscribe",
          "hub.verify_token": sim.verifyToken,
          "hub.challenge": "1",
        },
        headers: {},
        rawBody: Buffer.alloc(0),
      }).ok,
      true,
    );
  });

  it("enforces the 24-hour window for free-form messages but not templates", async () => {
    let now = new Date("2026-05-01T10:00:00Z");
    const sim = new SimulatorProvider({ now: () => now });
    const phone = "+919000000002";
    const outside = await sim.sendText(phone, "hello");
    assert.ok(!outside.ok && outside.reengagementRequired);
    assert.equal((await sim.sendTemplate(phone, "order_approved", "en", ["#1"])).ok, true);
    sim.inbound(phone, { text: "hi" });
    assert.equal((await sim.sendText(phone, "hello")).ok, true);
    now = new Date("2026-05-02T10:00:01Z");
    assert.equal((await sim.sendButtons(phone, "x", [{ id: "a", title: "A" }])).ok, false);
    const lax = new SimulatorProvider({ enforceWindow: false });
    assert.equal((await lax.sendText(phone, "x")).ok, true);
  });

  it("records every outbound kind, simulates statuses and injected failures", async () => {
    const sim = new SimulatorProvider();
    const phone = "+919000000003";
    sim.inbound(phone, { text: "hi" });
    const t = await sim.sendText(phone, "hello");
    await sim.sendList(phone, "Menu", "Menu", [{ rows: [{ id: "a", title: "A" }] }]);
    await sim.sendCtaUrl(phone, "Order", "Open", "https://x.test/o/1");
    await sim.sendDocument(phone, { link: "https://x.test/i.pdf", filename: "i.pdf" });
    assert.deepEqual(
      sim.outboundTo(phone).map((m) => m.kind),
      ["text", "list", "cta", "document"],
    );
    assert.ok(t.ok);
    const st = sim.status(t.messageId, "read");
    assert.equal(sim.outboundTo(phone)[0]?.status, "read");
    const [ev] = sim.parseInbound(st);
    assert.ok(ev?.kind === "status" && ev.status === "read" && ev.recipient === phone);
    const failed = sim.parseInbound(sim.status("unknown-id", "failed", 131026))[0];
    assert.ok(failed?.kind === "status" && failed.error?.code === 131026);
    sim.failNext(131026);
    const f = await sim.sendText(phone, "x");
    assert.ok(!f.ok && /undeliverable/.test(f.reason));
    assert.deepEqual(sim.phones(), [phone]);
    assert.equal((await sim.downloadMedia("media.sim.1"))?.mimeType, "audio/ogg");
    assert.equal(await sim.downloadMedia("other"), null);
    sim.clear();
    assert.equal(sim.log.length, 0);
  });
});

describe("DisabledProvider", () => {
  it("never sends and refuses webhooks", async () => {
    const p = new DisabledProvider();
    assert.equal(p.verifyWebhook().ok, false);
    assert.deepEqual(p.parseInbound(), []);
    for (const r of [
      await p.sendText(),
      await p.sendButtons(),
      await p.sendList(),
      await p.sendCtaUrl(),
      await p.sendTemplate(),
      await p.sendDocument(),
    ]) {
      assert.ok(!r.ok && /not configured/.test(r.reason));
    }
    assert.equal(await p.downloadMedia(), null);
  });
});
