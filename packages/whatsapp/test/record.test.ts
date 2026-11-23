import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { classifyMetaPayload, parseMetaWebhook, redactMetaPayload } from "../src/index.ts";

const REAL_PHONE = "919876543210";
const OTHER_PHONE = "919812345678";

/** Shapes as documented by Meta (Cloud API webhooks), with fake-but-realistic values. */
function payload(value: Record<string, unknown>) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "102290129340398",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550783881", phone_number_id: "106540352242922" },
              ...value,
            },
          },
        ],
      },
    ],
  };
}
const contacts = [{ profile: { name: "Ramesh Gupta" }, wa_id: REAL_PHONE }];
const msg = (extra: Record<string, unknown>) => ({
  from: REAL_PHONE,
  id: "wamid.HBgLMTY0NjcwNDM1OTUVAgASGBQzQUY1RjU3RkY5OTA2OTE1OTQ1NAA=",
  timestamp: "1732345678",
  ...extra,
});

const SAMPLES = {
  text: payload({
    contacts,
    messages: [
      msg({ type: "text", text: { body: "Ramesh here, 10 kulfi 2 fries to Shop 4 MG Road" } }),
    ],
  }),
  button: payload({
    contacts,
    messages: [
      msg({
        type: "interactive",
        context: {
          from: "15550783881",
          id: "wamid.HBgLMTY0NjcwNDM1OTUVAgARGBI4QUJDRDEyMzQ1Njc4OTAA",
        },
        interactive: {
          type: "button_reply",
          button_reply: { id: "repeat:place", title: "Place order" },
        },
      }),
    ],
  }),
  list: payload({
    contacts,
    messages: [
      msg({
        type: "interactive",
        interactive: {
          type: "list_reply",
          list_reply: { id: "menu:balance", title: "My balance", description: "Outstanding" },
        },
      }),
    ],
  }),
  template: payload({
    contacts,
    messages: [msg({ type: "button", button: { payload: "STOP", text: "Stop updates" } })],
  }),
  audio: payload({
    contacts,
    messages: [
      msg({
        type: "audio",
        audio: {
          mime_type: "audio/ogg; codecs=opus",
          sha256: "abc123=",
          id: "1234567890123456",
          voice: true,
        },
      }),
    ],
  }),
  image: payload({
    contacts,
    messages: [
      msg({
        type: "image",
        image: {
          caption: `call me on +${OTHER_PHONE}`,
          mime_type: "image/jpeg",
          sha256: "xyz=",
          id: "9876543210987654",
        },
      }),
    ],
  }),
  status: payload({
    statuses: [
      {
        id: "wamid.HBgLMTY0NjcwNDM1OTUVAgARGBI4QUJDRDEyMzQ1Njc4OTAA",
        status: "failed",
        timestamp: "1732345680",
        recipient_id: REAL_PHONE,
        conversation: { id: "6ceb9d929c01b1d5a18b9bd5e20e9ec6", origin: { type: "utility" } },
        pricing: { billable: true, pricing_model: "CBP", category: "utility" },
        errors: [
          {
            code: 131026,
            title: "Message undeliverable",
            error_data: { details: "Receiver is incapable of receiving this message" },
          },
        ],
      },
      { id: "wamid.second", status: "read", timestamp: "1732345690", recipient_id: OTHER_PHONE },
    ],
  }),
};

describe("webhook fixture recording", () => {
  it("names what each payload contains", () => {
    assert.deepEqual(classifyMetaPayload(SAMPLES.text), ["text"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.button), ["interactive-button_reply"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.list), ["interactive-list_reply"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.template), ["button"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.audio), ["audio"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.image), ["image"]);
    assert.deepEqual(classifyMetaPayload(SAMPLES.status), ["status-failed", "status-read"]);
    assert.deepEqual(classifyMetaPayload({ object: "page" }), []);
    assert.deepEqual(classifyMetaPayload(null), []);
    assert.deepEqual(
      classifyMetaPayload({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              { field: "account_update" },
              { field: "messages", value: { messages: [{}] } },
            ],
          },
        ],
      }),
      ["field-account_update", "unknown"],
    );
  });

  it("removes personal data but keeps Meta's shape, our button ids and what the parser needs", () => {
    for (const [name, sample] of Object.entries(SAMPLES)) {
      const redacted = redactMetaPayload(sample);
      const json = JSON.stringify(redacted);
      assert.ok(!json.includes("9876543210"), `${name}: phone digits removed`);
      assert.ok(!json.includes("9812345678"), `${name}: phone in free text removed`);
      assert.ok(!json.includes("Ramesh"), `${name}: names removed`);
      assert.ok(!json.includes("MG Road"), `${name}: message text removed`);
      assert.ok(
        !json.includes("102290129340398") && !json.includes("106540352242922"),
        `${name}: account ids removed`,
      );
      assert.ok(!json.includes("wamid.HBg"), `${name}: message ids replaced`);
      // Same event kinds before and after.
      const before = parseMetaWebhook(sample).map((e) =>
        e.kind === "message" ? e.type : e.status,
      );
      const after = parseMetaWebhook(redacted).map((e) =>
        e.kind === "message" ? e.type : e.status,
      );
      assert.deepEqual(after, before, `${name}: still parses the same`);
    }
    const r = redactMetaPayload(SAMPLES.text);
    const v = r.entry[0]!.changes[0]!.value as unknown as {
      contacts: Array<{ wa_id: string }>;
      messages: Array<{ from: string }>;
    };
    assert.equal(v.messages[0]!.from, v.contacts[0]!.wa_id, "from still matches the contact");
    assert.match(v.messages[0]!.from, /^9190000\d{5}$/);
    const b = redactMetaPayload(SAMPLES.button);
    assert.match(
      JSON.stringify(b),
      /"id":"repeat:place","title":"Place order"/,
      "our reply ids are kept",
    );
    const s = redactMetaPayload(SAMPLES.status);
    assert.match(JSON.stringify(s), /"code":131026/, "error codes are kept");
  });

  it("every fixture in test/fixtures/meta*/ parses to the kind its file name says", () => {
    const base = path.dirname(fileURLToPath(import.meta.url));
    const dirs = ["fixtures/meta-simulated", "fixtures/meta-recorded"]
      .map((d) => path.join(base, d))
      .filter((d) => existsSync(d));
    let count = 0;
    for (const dir of dirs) {
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
        const body: unknown = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
        const kind = file.replace(/\.json$/, "");
        assert.ok(classifyMetaPayload(body).includes(kind), `${file} contains ${kind}`);
        const events = parseMetaWebhook(body);
        assert.ok(events.length > 0, `${file}: parsed`);
        if (kind === "text")
          assert.ok(events.some((e) => e.kind === "message" && e.type === "text"));
        if (kind.startsWith("interactive-") || kind === "button")
          assert.ok(events.some((e) => e.kind === "message" && e.type === "reply" && e.replyId));
        if (kind === "audio")
          assert.ok(events.some((e) => e.kind === "message" && e.type === "audio"));
        if (kind.startsWith("status-"))
          assert.ok(events.some((e) => e.kind === "status" && e.status === kind.slice(7)));
        count++;
      }
    }
    assert.ok(count >= 5, `at least the simulated fixtures (found ${count})`);
  });
});
