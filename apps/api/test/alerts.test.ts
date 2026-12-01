import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { dailySummaryLines, runBridgeAlert, runDailySummary } from "../src/services/alerts.ts";
import { placeCustomerOrder } from "../src/services/orders.ts";
import { updateSettings } from "../src/services/settings.ts";
import { SYSTEM, TestClock, seed, startTestServer, type Seed, type TestServer } from "./helpers.ts";

const STAFF = "+919000000088";

describe("owner alerts on WhatsApp (V-2.2, V-2.3)", () => {
  let t: TestServer;
  let s: Seed;
  const clock = new TestClock("2026-03-10T05:30:00Z"); // 11:00 IST

  before(async () => {
    t = await startTestServer({ ACCOUNTING_MODE: "tally" }, { clock });
    s = await seed(t.ctx);
    await updateSettings(t.ctx, SYSTEM, {
      whatsapp: {
        staffAlertNumbers: [STAFF],
        templates: { staff_alert: { name: "staff_alert", language: "en" } },
      },
      alerts: { dailySummary: true },
    });
    // Corner Kirana's opening balance is long overdue; Sunrise orders today.
    await t.ctx.col.customers.updateOne(
      { _id: s.customers.corner._id },
      { $set: { openingBalanceDate: "2026-01-01" } },
    );
    const sunrise = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    await placeCustomerOrder(t.ctx, sunrise, {
      lines: [{ itemId: s.items.kulfi._id, qty: 4 }],
      source: "web",
    });
    // The new-order alert goes out in the background; let it finish before the summary tests.
    await t.ctx.events.idle();
  });
  after(() => t.close());

  const notes = (event: string) =>
    t.ctx.col.notifications.find({ event }).sort({ createdAt: 1 }).toArray();
  const summaryToStaff = () =>
    JSON.stringify(
      t.ctx.simulator!.conversation(STAFF).find((m) => JSON.stringify(m).includes("Daily summary")),
    );

  it("daily summary: once a day at the chosen time, one line for the template", async () => {
    assert.equal(await runDailySummary(t.ctx), false, "11:00 is before 20:00");
    clock.set("2026-03-10T14:35:00Z"); // 20:05 IST
    assert.deepEqual(await dailySummaryLines(t.ctx), [
      "Daily summary, 10 Mar (Demo Frozen Foods)",
      "Orders today: 1 · ₹105.00",
      "Waiting for review: 1",
      "Sync problems: 0",
      "Overdue: ₹500.00",
      "Top overdue: Corner Kirana ₹500.00",
    ]);
    assert.equal(await runDailySummary(t.ctx), true);
    assert.equal(await runDailySummary(t.ctx), false, "not twice on the same day");
    const [n] = await notes("staff_daily_summary");
    assert.equal(n?.to, STAFF);
    assert.equal(n?.mode, "template", "outside the 24-hour window");
    assert.match(n?.summary ?? "", /^Daily summary, 10 Mar[\s\S]*\nOverdue: ₹500\.00/);
    // Meta rejects template parameters with line breaks.
    assert.match(summaryToStaff(), /Orders today: 1 · ₹105\.00 · Waiting for review: 1/);
    assert.doesNotMatch(summaryToStaff(), /\\n/);

    clock.set("2026-03-11T14:31:00Z"); // next day, 20:01 IST
    assert.equal(await runDailySummary(t.ctx), true);
    assert.equal((await notes("staff_daily_summary")).length, 2);
  });

  it("daily summary is off by default and needs a staff alert number", async () => {
    await updateSettings(t.ctx, SYSTEM, { alerts: { dailySummary: false } });
    clock.set("2026-03-12T15:00:00Z");
    assert.equal(await runDailySummary(t.ctx), false);
    await updateSettings(t.ctx, SYSTEM, {
      alerts: { dailySummary: true },
      whatsapp: { staffAlertNumbers: [] },
    });
    assert.equal(await runDailySummary(t.ctx), false);
    await updateSettings(t.ctx, SYSTEM, { whatsapp: { staffAlertNumbers: [STAFF] } });
  });

  it("bridge offline: once per outage in business hours, then 'connected again'", async () => {
    const beat = (reachable = true, offlineSince?: Date) =>
      t.ctx.col.bridge.updateOne(
        { _id: "bridge" },
        {
          $set: {
            lastHeartbeatAt: clock.now(),
            tallyReachable: reachable,
            ...(offlineSince ? { offlineSince } : {}),
          },
        },
        { upsert: true },
      );
    clock.set("2026-03-13T05:30:00Z"); // 11:00 IST
    await beat();
    clock.advance(10 * 60_000);
    assert.equal(await runBridgeAlert(t.ctx), null, "10 minutes is within the limit");
    clock.advance(6 * 60_000);
    assert.equal(await runBridgeAlert(t.ctx), "alerted");
    assert.equal(await runBridgeAlert(t.ctx), null, "once per outage");
    const [off] = await notes("staff_bridge_offline");
    assert.match(off?.summary ?? "", /has not called in since 11:00 am \(16 min\)/);

    await beat();
    assert.equal(await runBridgeAlert(t.ctx), "recovered");
    assert.equal(await runBridgeAlert(t.ctx), null);
    assert.equal((await notes("staff_bridge_back")).length, 1);

    // The bridge runs but Tally is closed: heartbeats continue with tallyReachable false.
    const closedAt = clock.now();
    await beat(false, closedAt);
    clock.advance(16 * 60_000);
    await beat(false, closedAt);
    assert.equal(await runBridgeAlert(t.ctx), "alerted");
    assert.match((await notes("staff_bridge_offline"))[1]?.summary ?? "", /cannot reach Tally/);
    await t.ctx.col.bridge.updateOne(
      { _id: "bridge" },
      { $set: { tallyReachable: true }, $unset: { offlineSince: "" } },
    );
    assert.equal(await runBridgeAlert(t.ctx), "recovered");
  });

  it("bridge offline waits for business hours, and stays quiet when switched off", async () => {
    clock.set("2026-03-13T17:00:00Z"); // 22:30 IST
    await t.ctx.col.bridge.updateOne(
      { _id: "bridge" },
      { $set: { lastHeartbeatAt: clock.now(), tallyReachable: true } },
    );
    clock.advance(30 * 60_000); // 23:00 IST, quiet for 30 minutes
    assert.equal(await runBridgeAlert(t.ctx), null, "outside business hours");
    clock.set("2026-03-14T04:00:00Z"); // 09:30 IST next morning, still quiet
    assert.equal(await runBridgeAlert(t.ctx), "alerted");

    await updateSettings(t.ctx, SYSTEM, { alerts: { bridgeOffline: false } });
    await t.ctx.col.bridge.updateOne(
      { _id: "bridge" },
      { $set: { lastHeartbeatAt: new Date("2026-03-14T03:00:00Z") } },
    );
    assert.equal(await runBridgeAlert(t.ctx), null);
    await updateSettings(t.ctx, SYSTEM, {
      alerts: { bridgeOffline: true },
      accounting: { mode: "none" },
    });
    assert.equal(await runBridgeAlert(t.ctx), null, "no Tally, no bridge alerts");
  });
});
