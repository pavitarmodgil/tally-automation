import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { initialsFor, setupCode, type Checklist } from "../src/services/setup.ts";
import { pricingSettings } from "../src/services/quotes.ts";
import { getSettings, updateSettings } from "../src/services/settings.ts";
import { Client, SYSTEM, startTestServer, type TestServer } from "./helpers.ts";

const PASSWORD = "a long first password";

describe("first-run setup (V-1.14)", () => {
  let t: TestServer;
  let owner: Client;
  const code = () => setupCode(t.ctx.config.APP_SECRET);

  before(async () => {
    t = await startTestServer({ ACCOUNTING_MODE: "tally", TALLY_TRANSPORT: "bridge" });
    owner = new Client(t.url);
  });
  after(() => t.close());

  const claim = (c: Client, over: Record<string, string> = {}) =>
    c.post("/api/admin/setup/claim", {
      code: code(),
      businessName: "Sharma Frozen Foods",
      name: "Asha Sharma",
      username: "Asha",
      password: PASSWORD,
      ...over,
    });

  it("a fresh install asks for setup, and only the right code creates the owner", async () => {
    const me = await owner.get("/api/admin/me");
    assert.deepEqual(me.body, { user: null, needsSetup: true });

    const wrong = await claim(owner, { code: "AAAA-BBBB-CCCC" });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error.code, "BAD_SETUP_CODE");
    const weak = await claim(owner, { password: "short" });
    assert.equal(weak.status, 400, "the password policy applies");

    // Lower case, no dashes: still the same code.
    const ok = await claim(owner, { code: code().toLowerCase().replaceAll("-", "") });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.body.user.username, "asha");
    assert.equal(ok.body.user.role, "owner");

    const after = await owner.get("/api/admin/me");
    assert.equal(after.body.user.name, "Asha Sharma");
    assert.deepEqual(after.body.business, { name: "Sharma Frozen Foods", initials: "SFF" });
    assert.equal(after.body.setupComplete, false);
    const audit = await t.ctx.col.auditLog.findOne({ action: "setup.claim" });
    assert.equal(audit?.actor.name, "Asha Sharma");
  });

  it("can never be claimed twice", async () => {
    const other = new Client(t.url);
    assert.equal((await other.get("/api/admin/me")).body.needsSetup, false);
    const again = await claim(other, { username: "mallory" });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "ALREADY_SET_UP");
    assert.equal(await t.ctx.col.users.countDocuments(), 1);
  });

  it("the checklist reads each step from the data", async () => {
    const list = (await owner.get("/api/admin/setup")).body as Checklist;
    assert.deepEqual(
      list.steps.map((s) => [s.key, s.done]),
      [
        ["business", false],
        ["tally", false],
        ["catalog", false],
        ["staff", false],
        ["whatsapp", false],
      ],
    );
    assert.equal(list.steps[0]?.status, "Missing: state, GSTIN, address, WhatsApp number.");
    const fresh = await getSettings(t.ctx);
    assert.equal(fresh.business.stateCode, undefined);
    assert.equal(list.steps[1]?.status, "No bridge key yet.");
    assert.equal(list.steps[3]?.status, "Only you can sign in so far.");
    assert.equal(list.bridgeKeyCreated, false);
    // No default state: nothing can be priced until the owner chooses it, because the state
    // decides CGST + SGST or IGST. (It used to default to Maharashtra.)
    assert.throws(() => pricingSettings(fresh), {
      status: 409,
      code: "BUSINESS_STATE_MISSING",
    });

    await updateSettings(t.ctx, SYSTEM, {
      business: {
        stateCode: "27",
        gstin: "27AAPFU0939F1ZV",
        address: "Pune",
        whatsappNumber: "+919000000099",
      },
    });
    await owner.post("/api/admin/sync/bridge-key");
    await t.ctx.col.bridge.updateOne(
      { _id: "bridge" },
      { $set: { lastHeartbeatAt: t.ctx.clock.now(), tallyReachable: true, agentVersion: "1.1.0" } },
    );
    await owner.post("/api/admin/users", {
      username: "neha",
      name: "Neha",
      role: "staff",
      password: "another long password",
    });
    const next = (await owner.get("/api/admin/setup")).body as Checklist;
    assert.deepEqual(
      next.steps.filter((s) => s.done).map((s) => s.key),
      ["business", "tally", "staff"],
    );
    assert.equal(next.steps[1]?.status, "Connected (bridge 1.1.0).");
    assert.equal(next.steps[2]?.status, "0 items, 0 customers.");
    assert.equal(next.doneCount, 3);
  });

  it("WhatsApp test: template outside the 24-hour window, text inside it", async () => {
    const bad = await owner.post("/api/admin/setup/whatsapp-test", { phone: "12" });
    assert.equal(bad.status, 400);

    const outside = await owner.post("/api/admin/setup/whatsapp-test", { phone: "98200 12345" });
    assert.equal(outside.status, 200);
    assert.equal(outside.body.test.status, "not_sent");
    assert.match(outside.body.test.reason, /no approved template/);
    assert.equal(outside.body.checklist.steps[4].done, false);

    // The owner messages the business number first: now a plain text goes out.
    t.ctx.simulator!.inbound("+919820012345", { text: "hi" });
    await t.ctx.col.waContacts.updateOne(
      { _id: "+919820012345" },
      { $set: { lastInboundAt: t.ctx.clock.now() } },
      { upsert: true },
    );
    const inside = await owner.post("/api/admin/setup/whatsapp-test", { phone: "+91 98200 12345" });
    assert.equal(inside.body.test.status, "sent");
    assert.equal(inside.body.checklist.steps[4].status, "Sent to +91 98200 12345.");
    const sent = t.ctx.simulator!.conversation("+919820012345").at(-1);
    assert.match(JSON.stringify(sent), /WhatsApp messages are working/);
  });

  it("finishing is recorded; staff cannot see or change setup", async () => {
    const staff = new Client(t.url);
    await staff.post("/api/admin/login", { username: "neha", password: "another long password" });
    assert.equal((await staff.get("/api/admin/setup")).status, 403);
    assert.equal((await staff.post("/api/admin/setup/complete")).status, 403);

    const done = await owner.post("/api/admin/setup/complete");
    assert.ok((done.body as Checklist).completedAt);
    assert.equal((await owner.get("/api/admin/me")).body.setupComplete, true);
  });

  it("codes and initials", () => {
    assert.match(code(), /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(setupCode("same secret"), setupCode("same secret"), "stable across restarts");
    assert.notEqual(setupCode("one secret"), setupCode("another secret"));
    assert.equal(initialsFor("Sharma Frozen Foods"), "SFF");
    assert.equal(initialsFor("Sharma & Sons"), "SS");
    assert.equal(initialsFor("Kwality"), "KW");
    assert.equal(initialsFor("!!!"), "TA");
  });
});
