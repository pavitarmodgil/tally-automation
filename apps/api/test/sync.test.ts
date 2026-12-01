import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { HttpBridgeApi, runOnce } from "@tally/bridge";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import { placeCustomerOrder } from "../src/services/orders.ts";
import { recordReceipt } from "../src/services/receipts.ts";
import {
  acquireLock,
  inProcessBridgeApi,
  runDirectBridgeRound,
  runSchedulerRound,
} from "../src/services/scheduler.ts";
import { updateSettings } from "../src/services/settings.ts";
import { claimJobs, expireLeases, reportJob } from "../src/services/sync.ts";
import type { Client } from "./helpers.ts";
import {
  SYSTEM,
  TestClock,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

describe("accounting sync: outbox, bridge protocol, fake Tally", () => {
  let t: TestServer;
  let s: Seed;
  let tally: FakeTally;
  let key = "";
  let owner: Client;
  let staff: Client;
  const clock = new TestClock("2026-03-20T05:30:00Z");

  before(async () => {
    tally = await startFakeTally({
      masters: {
        company: "Demo Frozen Foods",
        ledgers: [
          "Sales",
          "CGST",
          "SGST",
          "IGST",
          "Round Off",
          "Cash",
          "Bank",
          "Sunrise Bakery",
          "Mysore Cafe",
        ],
        stockItems: [
          { name: "Kulfi_Punjabi_60ml", baseUnits: "pcs" },
          { name: "Vanilla_750ml_Combo", baseUnits: "pcs" },
          { name: "FrenchFries_2.5Kg", baseUnits: "PKT" },
        ],
        units: ["pcs", "PKT"],
      },
    });
    t = await startTestServer({ TALLY_URL: tally.url }, { clock });
    s = await seed(t.ctx);
    owner = await loginAs(t, "owner");
    staff = await loginAs(t, "staff");
    key = (await owner.post("/api/admin/sync/bridge-key")).body.key;
  });
  after(async () => {
    await t.close();
    await tally.close();
  });
  beforeEach(() => tally.setMode("normal"));

  const bridge = () => new HttpBridgeApi(t.url, key);
  async function approvedOrder(customer: keyof Seed["customers"] = "sunrise", qty = 4) {
    const c = (await t.ctx.col.customers.findOne({ _id: s.customers[customer]._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, c, {
      lines: [
        { itemId: s.items.kulfi._id, qty },
        { itemId: s.items.fries._id, qty: 1 },
      ],
      source: "web",
    });
    const r = await staff.post(`/api/admin/orders/${order._id}/approve`);
    assert.equal(r.status, 200, r.text);
    return r.body.order;
  }
  const jobOf = (orderId: string) => t.ctx.col.syncJobs.findOne({ refId: orderId });

  it("rejects bridge calls without the right key; the key is stored hashed", async () => {
    const anon = await fetch(`${t.url}/api/bridge/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(anon.status, 401);
    const wrong = new HttpBridgeApi(t.url, "tb_wrong");
    await assert.rejects(() => wrong.claim(1), /Bridge key/);
    assert.match(key, /^tb_[A-Za-z0-9_-]{43}$/);
    const stored = await t.ctx.col.bridge.findOne({ _id: "bridge" });
    assert.notEqual(stored?.keyHash, key);
    assert.equal(stored?.keyPrefix, key.slice(0, 7));
    assert.equal((await staff.post("/api/admin/sync/bridge-key")).status, 403);
  });

  it("approve → claim → post → created: order synced, sales voucher in Tally", async () => {
    const order = await approvedOrder();
    assert.equal(order.sync.state, "queued");
    const { reports } = await runOnce({ api: bridge(), tallyUrl: tally.url });
    assert.ok(reports.some((r) => r.outcome === "created"));
    const job = await jobOf(order.id);
    assert.equal(job?.state, "synced");
    assert.ok(job?.lastVchId);
    const detail = await staff.get(`/api/admin/orders/${order.id}`);
    assert.equal(detail.body.order.sync.state, "synced");
    assert.ok(detail.body.timeline.some((e: { title: string }) => e.title === "Recorded in Tally"));
    const voucher = tally.vouchers.find((v) => v.number === order.invoiceNumber);
    assert.equal(voucher?.party, "Sunrise Bakery");
    const overview = await staff.get("/api/admin/sync");
    assert.equal(overview.body.bridge.tallyReachable, true);
    assert.ok(overview.body.bridge.lastSyncAt);
    assert.match(
      tally.requests.at(-1) ?? "",
      /<NARRATION>Order #\d+ via WhatsApp link<\/NARRATION>/,
    );
  });

  it("by default the party is debited and Sales credited, as TallyPrime records them (ADR 0013)", async () => {
    // Verified 2026-12-01 against 1,923 Sales vouchers TallyPrime created itself:
    // party ISDEEMEDPOSITIVE=Yes with a negative amount (Dr); Sales and taxes No, positive (Cr).
    const order = await approvedOrder();
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    const xml =
      tally.requests.find((r) => r.includes(`<VOUCHERNUMBER>${order.invoiceNumber}<`)) ?? "";
    const entry = (ledger: string) =>
      xml.match(
        new RegExp(
          `<LEDGERNAME>${ledger}</LEDGERNAME>\\s*<ISDEEMEDPOSITIVE>(Yes|No)</ISDEEMEDPOSITIVE>\\s*<AMOUNT>(-?)`,
        ),
      );
    const party = entry("Sunrise Bakery");
    assert.ok(party, "party ledger entry present");
    assert.equal(party[1], "Yes");
    assert.equal(party[2], "-");
  });

  it("receipts sync as Receipt vouchers against the invoice", async () => {
    const order = await approvedOrder();
    const receipt = await recordReceipt(t.ctx, SYSTEM, {
      customerId: s.customers.sunrise._id,
      amountPaise: 5000,
      mode: "upi",
      reference: "UTR99",
      allocations: [{ orderId: order.id, amountPaise: 5000 }],
    });
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    const job = await t.ctx.col.syncJobs.findOne({ refId: receipt._id });
    assert.equal(job?.state, "synced");
    assert.equal((await t.ctx.col.receipts.findOne({ _id: receipt._id }))?.sync?.state, "synced");
    assert.ok(tally.vouchers.some((v) => v.type === "Receipt" && v.number === receipt.number));
  });

  it("rejected → failed with a plain-language hint; fix the name and retry → synced (names live)", async () => {
    const order = await approvedOrder("corner"); // "Corner Kirana" isn't a Tally ledger
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    const failed = await jobOf(order.id);
    assert.equal(failed?.state, "failed");
    assert.match(failed?.hint ?? "", /Ledger 'Corner Kirana' doesn't exist in Tally/);
    const detail = await owner.get(`/api/admin/orders/${order.id}`);
    assert.equal(detail.body.order.sync.state, "failed");
    assert.match(detail.body.order.sync.hint, /Corner Kirana/);
    assert.equal(
      (await staff.post(`/api/admin/sync/jobs/${failed!._id}/resolve`, { action: "mark_synced" }))
        .status,
      403,
      "staff can't resolve",
    );
    await owner.patch(`/api/admin/customers/${s.customers.corner._id}`, {
      tallyLedgerName: "Mysore Cafe",
    });
    assert.equal((await staff.post(`/api/admin/sync/jobs/${failed!._id}/retry`)).status, 200);
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    assert.equal((await jobOf(order.id))?.state, "synced");
    await owner.patch(`/api/admin/customers/${s.customers.corner._id}`, {
      tallyLedgerName: "Corner Kirana",
    });
    assert.equal(
      (await staff.post(`/api/admin/sync/jobs/${failed!._id}/retry`)).status,
      409,
      "only failed jobs can be retried",
    );
  });

  it("Tally offline: nothing is claimed, the PC shows offline, jobs wait", async () => {
    tally.setMode("offline");
    const order = await approvedOrder();
    const r = await runOnce({ api: bridge(), tallyUrl: tally.url });
    assert.equal(r.tallyReachable, false);
    assert.equal((await jobOf(order.id))?.state, "queued");
    const dash = await owner.get("/api/admin/dashboard");
    assert.equal(dash.body.tally.tallyReachable, false);
    assert.ok(dash.body.tally.offlineSince);
    tally.setMode("normal");
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    assert.equal((await jobOf(order.id))?.state, "synced");
    assert.equal((await owner.get("/api/admin/dashboard")).body.tally.offlineSince, null);
  });

  it("unreachable after claim → back to queued with backoff", async () => {
    const order = await approvedOrder();
    const [job] = await claimJobs(t.ctx, "test", 1);
    assert.equal(job?.docNumber, order.invoiceNumber);
    const after = await reportJob(t.ctx, {
      jobId: job!.jobId,
      outcome: "unreachable",
      error: "ECONNREFUSED",
    });
    assert.equal(after.state, "queued");
    assert.ok(after.nextAttemptAt > clock.now());
    assert.deepEqual(await claimJobs(t.ctx, "test", 5), [], "not due yet");
    clock.advance(60_000);
    assert.equal((await claimJobs(t.ctx, "test", 5)).length, 1);
    await reportJob(t.ctx, { jobId: job!.jobId, outcome: "unreachable" });
    clock.advance(60 * 60_000);
  });

  it("crash after Tally accepted → unknown → existence check → synced without a duplicate", async () => {
    const order = await approvedOrder();
    const queued = (await jobOf(order.id))!;
    tally.setMode("crash-after-accept");
    const r1 = await runOnce({ api: bridge(), tallyUrl: tally.url, timeoutMs: 2_000 });
    const mine = r1.reports.find((r) => r.jobId === queued._id);
    assert.equal(mine?.outcome, "ambiguous");
    const unknown = await jobOf(order.id);
    assert.equal(unknown?.state, "unknown");
    assert.equal(unknown?.verifyBeforePost, true);
    tally.setMode("normal");
    clock.advance(10 * 60_000);
    const r2 = await runOnce({ api: bridge(), tallyUrl: tally.url });
    const second = r2.reports.find((r) => r.jobId === queued._id);
    assert.deepEqual([second?.outcome, second?.existence], ["created", "exists"]);
    assert.equal((await jobOf(order.id))?.state, "synced");
    assert.equal(
      tally.vouchers.filter((v) => v.number === order.invoiceNumber).length,
      1,
      "exactly one voucher",
    );
  });

  it("lease expiry without a report → unknown (scheduler) → checked, then posted once", async () => {
    const order = await approvedOrder();
    const claimed = await claimJobs(t.ctx, "dead-bridge", 1);
    assert.equal(claimed[0]?.docNumber, order.invoiceNumber);
    assert.equal(await expireLeases(t.ctx), 0, "lease still valid");
    clock.advance(3 * 60_000);
    assert.equal(await runSchedulerRound(t.ctx), true);
    const job = await jobOf(order.id);
    assert.equal(job?.state, "unknown");
    assert.equal(job?.log.at(-1)?.outcome, "lease_expired");
    const r = await runOnce({ api: bridge(), tallyUrl: tally.url });
    const mine = r.reports.find((x) => x.jobId === job!._id);
    assert.deepEqual([mine?.outcome, mine?.existence], ["created", "absent"]);
    assert.equal(tally.vouchers.filter((v) => v.number === order.invoiceNumber).length, 1);
    // A late report from the dead bridge after the job is final is ignored.
    assert.equal(
      (await reportJob(t.ctx, { jobId: job!._id, outcome: "unreachable" })).state,
      "synced",
    );
  });

  it("three bridges polling at once: every voucher is posted exactly once", async () => {
    const orders = await Promise.all(Array.from({ length: 9 }, () => approvedOrder()));
    await Promise.all(
      [1, 2, 3].map(() => runOnce({ api: bridge(), tallyUrl: tally.url, batch: 4 })),
    );
    await runOnce({ api: bridge(), tallyUrl: tally.url, batch: 10 });
    for (const o of orders) {
      assert.equal(
        tally.vouchers.filter((v) => v.number === o.invoiceNumber).length,
        1,
        o.invoiceNumber,
      );
      assert.equal((await jobOf(o.id))?.state, "synced");
    }
  });

  it("unclear jobs can be resolved by hand (audited); repeated check failures stop auto-retry", async () => {
    const order = await approvedOrder();
    const [job] = await claimJobs(t.ctx, "x", 1);
    for (let i = 0; i < 5; i++) {
      await reportJob(t.ctx, { jobId: job!.jobId, outcome: "ambiguous", existence: "error" });
      clock.advance(60 * 60_000);
      if (i < 4) assert.equal((await claimJobs(t.ctx, "x", 1)).length, 1);
    }
    const stuck = await jobOf(order.id);
    assert.equal(stuck?.manualOnly, true);
    assert.match(stuck?.hint ?? "", /Day Book/);
    assert.deepEqual(await claimJobs(t.ctx, "x", 5), []);
    const xml = await staff.get(`/api/admin/orders/${order.id}/xml`);
    assert.match(
      xml.headers.get("content-disposition") ?? "",
      /attachment; filename="TA-\d\d-\d\d-\d{4}\.xml"/,
    );
    assert.match(xml.text, /<VOUCHER VCHTYPE="Sales" ACTION="Create">/);
    const jobXml = await staff.get(`/api/admin/sync/jobs/${stuck!._id}/xml`);
    assert.equal(jobXml.status, 200);
    const resolved = await owner.post(`/api/admin/sync/jobs/${stuck!._id}/resolve`, {
      action: "mark_synced",
    });
    assert.equal(resolved.body.state, "synced");
    assert.equal(
      (await owner.post(`/api/admin/sync/jobs/${stuck!._id}/resolve`, { action: "resend" })).status,
      409,
    );
    const audit = await owner.get("/api/admin/audit?action=sync.");
    assert.ok(audit.body.entries.some((e: { action: string }) => e.action === "sync.mark_synced"));
    const other = await approvedOrder();
    const [j2] = await claimJobs(t.ctx, "x", 1);
    await reportJob(t.ctx, { jobId: j2!.jobId, outcome: "ambiguous" });
    const resend = await owner.post(`/api/admin/sync/jobs/${j2!.jobId}/resolve`, {
      action: "resend",
    });
    assert.equal(resend.body.state, "queued");
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    assert.equal((await jobOf(other.id))?.state, "synced");
  });

  it("master check shows name mismatches before approval", async () => {
    await owner.post("/api/admin/sync/masters/refresh");
    await runOnce({ api: bridge(), tallyUrl: tally.url });
    const c = (await t.ctx.col.customers.findOne({ _id: s.customers.corner._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, c, {
      lines: [{ itemId: s.items.vanilla._id, qty: 2 }],
      source: "web",
    });
    const detail = await staff.get(`/api/admin/orders/${order._id}`);
    assert.deepEqual(detail.body.masterIssues, [
      'Customer ledger "Corner Kirana" is not in Tally.',
    ]);
    const overview = await staff.get("/api/admin/sync");
    assert.equal(overview.body.masters.stockItems, 3);
    assert.ok(overview.body.counts.synced >= 10);
  });

  it("direct transport runs the same loop in-process, under a lock", async () => {
    const order = await approvedOrder();
    assert.equal(await runDirectBridgeRound(t.ctx), true);
    assert.equal((await jobOf(order.id))?.state, "synced");
    const otherInstance = { ...t.ctx, instanceId: "another-instance" };
    assert.equal(
      await acquireLock(otherInstance, "direct-bridge", 60_000),
      false,
      "only one instance posts",
    );
    assert.equal(await runDirectBridgeRound(otherInstance), false);
    const api = inProcessBridgeApi(t.ctx);
    assert.equal(
      (await api.heartbeat({ agentVersion: "x", tallyReachable: true })).company,
      "Demo Frozen Foods",
    );
  });

  it("mode none: nothing to claim", async () => {
    await updateSettings(t.ctx, SYSTEM, { accounting: { mode: "none" } });
    assert.deepEqual(await claimJobs(t.ctx, "x", 5), []);
    assert.equal(await runDirectBridgeRound(t.ctx), false);
    await updateSettings(t.ctx, SYSTEM, { accounting: { mode: "tally" } });
  });
});

describe("accounting connectors", () => {
  let t: TestServer;
  let s: Seed;
  let tally: FakeTally;
  before(async () => {
    tally = await startFakeTally({
      masters: {
        company: "Demo Frozen Foods",
        ledgers: ["Sales", "CGST", "SGST", "Round Off", "Sunrise Bakery"],
        stockItems: [
          { name: "Kulfi_Punjabi_60ml", baseUnits: "pcs" },
          { name: "FrenchFries_2.5Kg", baseUnits: "PKT" },
        ],
      },
    });
    t = await startTestServer({ TALLY_URL: tally.url, TALLY_TRANSPORT: "direct" });
    s = await seed(t.ctx);
  });
  after(async () => {
    await t.close();
    await tally.close();
  });

  it("tally connector queues idempotently and can ask Tally directly; none does nothing", async () => {
    const { connectorFor, noneConnector } = await import("../src/services/connector.ts");
    const connector = await connectorFor(t.ctx);
    assert.equal(connector.mode, "tally");
    const c = (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))!;
    const { order } = await placeCustomerOrder(t.ctx, c, {
      lines: [{ itemId: s.items.kulfi._id, qty: 2 }],
      source: "web",
    });
    await assert.rejects(() => connector.postSales(order._id), /approved/);
    const staff = await loginAs(t, "staff");
    await staff.post(`/api/admin/orders/${order._id}/approve`);
    await t.ctx.col.syncJobs.deleteMany({ refId: order._id });
    const first = await connector.postSales(order._id);
    const again = await connector.postSales(order._id);
    assert.equal(first.jobId, again.jobId);
    const receipt = await recordReceipt(t.ctx, SYSTEM, {
      customerId: c._id,
      amountPaise: 100,
      mode: "cash",
    });
    assert.equal((await connector.postReceipt(receipt._id)).state, "queued");
    await assert.rejects(() => connector.postSales("missing"), /not found/);
    await assert.rejects(() => connector.postReceipt("missing"), /not found/);
    const approved = (await t.ctx.col.orders.findOne({ _id: order._id }))!;
    assert.equal(
      await connector.voucherExists("sales", approved.invoice!.number, approved.invoice!.date),
      "absent",
    );
    assert.equal(await runDirectBridgeRound(t.ctx), true);
    assert.equal(
      await connector.voucherExists("sales", approved.invoice!.number, approved.invoice!.date),
      "exists",
    );
    assert.notEqual(await connector.fetchMasters(), undefined);
    assert.deepEqual(await noneConnector.postSales("x"), { state: "not_applicable" });
    assert.deepEqual(await noneConnector.postReceipt("x"), { state: "not_applicable" });
    assert.equal(await noneConnector.voucherExists("sales", "x", "2026-01-01"), "unknown");
    assert.equal(await noneConnector.fetchMasters(), null);
    await updateSettings(t.ctx, SYSTEM, { accounting: { mode: "none" } });
    assert.equal((await connectorFor(t.ctx)).mode, "none");
  });
});
