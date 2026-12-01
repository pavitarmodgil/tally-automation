import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { recordWebhookFixture } from "../src/services/webhook-recorder.ts";
import { startTestServer, type TestServer } from "./helpers.ts";

describe("WHATSAPP_RECORD_DIR: redacted webhook fixtures", () => {
  let t: TestServer;
  let dir: string;
  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "wa-record-"));
    t = await startTestServer({ WHATSAPP_RECORD_DIR: dir });
  });
  after(async () => {
    await t.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function deliver(wr: { rawBody: Buffer; headers: Record<string, string | undefined> }) {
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
  }

  it("keeps one redacted fixture per kind of verified payload and never overwrites", async () => {
    const sim = t.ctx.simulator!;
    const phone = "+919000000077";
    await deliver(sim.inbound(phone, { text: "Ramesh, 10 kulfi to Shop 4" }, "Ramesh Gupta"));
    await deliver(sim.inbound(phone, { text: "second text" }, "Ramesh Gupta"));
    await deliver(sim.inbound(phone, { replyId: "menu:order", title: "New order", list: true }));
    await deliver(sim.inbound(phone, { audio: true }));
    await deliver(sim.status("wamid.sim.x", "delivered"));
    const files = readdirSync(dir).sort();
    assert.deepEqual(files, [
      "audio.json",
      "interactive-list_reply.json",
      "status-delivered.json",
      "text.json",
    ]);
    const text = readFileSync(path.join(dir, "text.json"), "utf8");
    assert.ok(!text.includes("9000000077"), "phone redacted");
    assert.ok(!text.includes("Ramesh"), "name and text redacted");
    assert.match(text, /"body": "redacted text"/);
    assert.ok(!text.includes("second text"), "the first text fixture is kept");
  });

  it("refuses unsigned payloads before recording, and ignores junk", async () => {
    const before = readdirSync(dir).length;
    const res = await fetch(`${t.url}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ object: "whatsapp_business_account", entry: [] }),
    });
    assert.equal(res.status, 403);
    assert.deepEqual(recordWebhookFixture(t.ctx, dir, Buffer.from("not json")), []);
    assert.deepEqual(
      recordWebhookFixture(t.ctx, dir, Buffer.from(JSON.stringify({ object: "page" }))),
      [],
    );
    assert.equal(readdirSync(dir).length, before);
  });
});
