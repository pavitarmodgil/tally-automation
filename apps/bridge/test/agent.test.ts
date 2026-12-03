import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import { buildSalesVoucherXml, voucherExistsQuery } from "@tally/tally";
import type { BridgeHttpError } from "../src/index.ts";
import {
  HttpBridgeApi,
  isTallyReachable,
  postToTally,
  runOnce,
  startAgent,
  type BridgeApi,
  type ClaimedJob,
  type ImportReport,
  type JobReport,
  type MastersReport,
} from "../src/index.ts";

const COMPANY = "Demo Frozen Foods";

function saleXml(number: string, party = "Sunrise Bakery"): string {
  return buildSalesVoucherXml({
    company: COMPANY,
    voucherType: "Sales",
    voucherNumber: number,
    date: "2026-03-31",
    partyLedger: party,
    lines: [
      {
        stockItem: "Kulfi_Punjabi_60ml",
        unit: "pcs",
        qty: 4,
        ratePaise: 2500,
        discountBp: 0,
        amountPaise: 10000,
        gstRateBp: 500,
      },
    ],
    cgstPaise: 250,
    sgstPaise: 250,
    igstPaise: 0,
    roundOffPaise: 0,
    totalPaise: 10500,
    ledgers: { sales: "Sales", cgst: "CGST", sgst: "SGST", igst: "IGST", roundOff: "Round Off" },
    billWise: false,
    signConvention: "legacy",
  });
}

function job(number: string, over: Partial<ClaimedJob> = {}): ClaimedJob {
  return {
    jobId: `job-${number}`,
    kind: "sales",
    docNumber: number,
    xml: saleXml(number),
    verifyBeforePost: false,
    existsQueryXml: voucherExistsQuery({
      company: COMPANY,
      voucherType: "Sales",
      voucherNumber: number,
      date: "2026-03-31",
    }),
    ...over,
  };
}

/** A URL on a port nothing listens on (fetch blocks well-known ports such as 1). */
async function closedPortUrl(): Promise<string> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return `http://127.0.0.1:${port}`;
}

class FakeApi implements BridgeApi {
  queue: ClaimedJob[] = [];
  reports: JobReport[] = [];
  heartbeats: Array<{ tallyReachable: boolean }> = [];
  mastersSeen: MastersReport | null = null;
  importSeen: ImportReport | null = null;
  wantMasters = false;
  wantImport = false;
  async heartbeat(input: { agentVersion: string; tallyReachable: boolean }) {
    this.heartbeats.push(input);
    return { company: COMPANY, wantMasters: this.wantMasters, wantImport: this.wantImport };
  }
  async importSnapshot(r: ImportReport) {
    this.importSeen = r;
  }
  async claim(max: number) {
    return this.queue.splice(0, max);
  }
  async report(r: JobReport) {
    this.reports.push(r);
  }
  async masters(m: MastersReport) {
    this.mastersSeen = m;
  }
}

describe("bridge agent against fake Tally", () => {
  let tally: FakeTally;
  let api: FakeApi;
  before(async () => {
    tally = await startFakeTally({
      masters: {
        company: COMPANY,
        ledgers: ["Sales", "CGST", "SGST", "Sunrise Bakery"],
        stockItems: [
          {
            name: "Kulfi_Punjabi_60ml",
            baseUnits: "pcs",
            group: "Kulfi",
            hsn: "2105",
            gstRateBp: 500,
          },
          // HSN and rate kept on the stock group, as Tally allows.
          { name: "Veg_Patty_1kg", baseUnits: "pkt", group: "Burgers" },
        ],
        stockGroups: [{ name: "Burgers", hsn: "20041000", gstRateBp: 1200 }],
        debtors: [
          {
            name: "Sunrise Bakery",
            gstin: "27AAPFU0939F1ZV",
            state: "Maharashtra",
            address: ["Shop 4, FC Road", "Pune"],
            pincode: "411005",
            mobile: "9820000001",
          },
        ],
      },
    });
  });
  after(() => tally.close());
  beforeEach(() => {
    api = new FakeApi();
    tally.setMode("normal");
  });

  it("posts claimed jobs and reports created / rejected", async () => {
    api.queue.push(
      job("DF/25-26/0001"),
      job("DF/25-26/0002", { xml: saleXml("DF/25-26/0002", "Unknown Party") }),
    );
    const { reports } = await runOnce({ api, tallyUrl: tally.url });
    assert.deepEqual(
      reports.map((r) => r.outcome),
      ["created", "rejected"],
    );
    assert.match(reports[1]?.raw ?? "", /Unknown Party/);
    assert.equal(api.heartbeats[0]?.tallyReachable, true);
  });

  it("Tally offline: heartbeat says so and nothing is claimed", async () => {
    tally.setMode("offline");
    api.queue.push(job("DF/25-26/0003"));
    const { tallyReachable, reports } = await runOnce({ api, tallyUrl: tally.url });
    assert.equal(tallyReachable, false);
    assert.equal(reports.length, 0);
    assert.equal(api.queue.length, 1, "job stays queued");
    assert.equal(api.heartbeats[0]?.tallyReachable, false);
  });

  it("connection refused is 'unreachable'; crash after accept is 'ambiguous' (never re-posted blindly)", async () => {
    const refused = await postToTally(await closedPortUrl(), "<x/>", 10_000);
    assert.equal(refused.kind, "unreachable", JSON.stringify(refused));
    tally.setMode("crash-after-accept");
    const before = tally.vouchers.length;
    const r = await postToTally(tally.url, saleXml("DF/25-26/0004"), 2_000);
    assert.equal(r.kind, "ambiguous");
    assert.equal(tally.vouchers.length, before + 1, "Tally stored it although we got no answer");
    tally.setMode("slow", 500);
    assert.equal((await postToTally(tally.url, saleXml("DF/25-26/0005"), 100)).kind, "ambiguous");
  });

  it("verifyBeforePost: an existing voucher is reported created without posting again", async () => {
    const before = tally.vouchers.filter((v) => v.number === "DF/25-26/0004").length;
    api.queue.push(job("DF/25-26/0004", { verifyBeforePost: true }));
    const { reports } = await runOnce({ api, tallyUrl: tally.url });
    assert.deepEqual([reports[0]?.outcome, reports[0]?.existence], ["created", "exists"]);
    assert.equal(
      tally.vouchers.filter((v) => v.number === "DF/25-26/0004").length,
      before,
      "no duplicate",
    );
  });

  it("verifyBeforePost: an absent voucher is posted", async () => {
    api.queue.push(job("DF/25-26/0099", { verifyBeforePost: true }));
    const { reports } = await runOnce({ api, tallyUrl: tally.url });
    assert.deepEqual([reports[0]?.outcome, reports[0]?.existence], ["created", "absent"]);
  });

  it("an unreadable existence answer is reported, not guessed", async () => {
    api.queue.push(
      job("DF/25-26/0100", {
        verifyBeforePost: true,
        existsQueryXml:
          "<ENVELOPE><HEADER><TALLYREQUEST>Export</TALLYREQUEST><ID>Nope</ID></HEADER></ENVELOPE>",
      }),
    );
    const { reports } = await runOnce({ api, tallyUrl: tally.url });
    assert.deepEqual([reports[0]?.outcome, reports[0]?.existence], ["ambiguous", "error"]);
  });

  it("reports masters when the API asks for them", async () => {
    api.wantMasters = true;
    await runOnce({ api, tallyUrl: tally.url });
    assert.deepEqual(api.mastersSeen?.stockItems, [
      { name: "Kulfi_Punjabi_60ml", baseUnits: "pcs" },
      { name: "Veg_Patty_1kg", baseUnits: "pkt" },
    ]);
    assert.ok(api.mastersSeen?.ledgers.includes("Sunrise Bakery"));
  });

  it("sends the import list (stock details, Sundry Debtors) when the API asks", async () => {
    api.wantImport = true;
    const logs: string[] = [];
    await runOnce({ api, tallyUrl: tally.url, log: (m) => logs.push(m) });
    assert.deepEqual(api.importSeen, {
      stockItems: [
        { name: "Kulfi_Punjabi_60ml", group: "Kulfi", unit: "pcs", hsn: "2105", gstRateBp: 500 },
        {
          name: "Veg_Patty_1kg",
          group: "Burgers",
          unit: "pkt",
          hsn: "20041000",
          hsnFrom: "Burgers",
          gstRateBp: 1200,
          gstRateFrom: "Burgers",
        },
      ],
      debtors: [
        {
          name: "Sunrise Bakery",
          gstin: "27AAPFU0939F1ZV",
          stateName: "Maharashtra",
          address: "Shop 4, FC Road, Pune",
          pincode: "411005",
          mobile: "9820000001",
        },
      ],
    });
    assert.ok(logs.some((l) => l.includes("Sent import list (2 stock items, 1 debtors)")));
  });

  it("does not send an import list when Tally answers with an error", async () => {
    api.wantImport = true;
    const logs: string[] = [];
    const answer = async (input: string | URL | Request, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      if (body.includes("TA Import")) return new Response("<RESPONSE>Unknown request</RESPONSE>");
      return fetch(input, init);
    };
    await runOnce({ api, tallyUrl: tally.url, fetchImpl: answer, log: (m) => logs.push(m) });
    assert.equal(api.importSeen, null);
    assert.ok(logs.some((l) => l.includes("Could not read the import list")));
  });

  it("startAgent loops until stopped and backs off on API errors", async () => {
    const logs: string[] = [];
    let calls = 0;
    const flaky: BridgeApi = {
      ...api,
      heartbeat: async () => {
        calls += 1;
        if (calls === 1) throw new Error("API down");
        return { company: COMPANY, wantMasters: false };
      },
      claim: async () => [],
      report: async () => {},
      masters: async () => {},
      importSnapshot: async () => {},
    };
    const agent = startAgent({
      api: flaky,
      tallyUrl: tally.url,
      intervalMs: 20,
      log: (m) => logs.push(m),
    });
    await new Promise((r) => setTimeout(r, 200));
    await agent.stop();
    assert.ok(calls >= 2);
    assert.ok(logs.some((l) => l.includes("API down")));
    assert.equal(await isTallyReachable(await closedPortUrl(), 3_000), false);
  });

  it("keeps a standalone process alive between rounds (regression: it exited after one)", async () => {
    // A process whose only work is the agent must not exit when a round ends.
    const agentUrl = new URL("../src/agent.ts", import.meta.url).href;
    const script = `
      import { startAgent } from ${JSON.stringify(agentUrl)};
      let rounds = 0;
      startAgent({
        api: {
          heartbeat: async () => { rounds++; return { company: "X", wantMasters: false }; },
          claim: async () => [], report: async () => {}, masters: async () => {},
          importSnapshot: async () => {},
        },
        tallyUrl: ${JSON.stringify(tally.url)},
        intervalMs: 50,
      });
      setTimeout(() => { console.log("rounds", rounds); process.exit(0); }, 600).unref();
    `;
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "pipe" });
    let out = "";
    child.stdout.on("data", (b: Buffer) => (out += b.toString()));
    const code = await new Promise<number | null>((r) => child.on("exit", r));
    assert.equal(code, 0);
    const rounds = Number(/rounds (\d+)/.exec(out)?.[1] ?? 0);
    assert.ok(rounds >= 3, `ran ${rounds} rounds before the 600 ms check (expected several)`);
  });
});

describe("HttpBridgeApi", () => {
  let server: Server;
  let url = "";
  const seen: Array<{ path: string; auth: string; body: unknown }> = [];
  before(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({
          path: req.url ?? "",
          auth: req.headers.authorization ?? "",
          body: body ? JSON.parse(body) : null,
        });
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/bridge/heartbeat")
          res.end(JSON.stringify({ company: COMPANY, wantMasters: false }));
        else if (req.url === "/api/bridge/claim") res.end(JSON.stringify({ jobs: [] }));
        else if (req.url === "/api/bridge/report" || req.url === "/api/bridge/import") res.end("");
        else if (req.url === "/api/bridge/masters") {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: { message: "Bad bridge key" } }));
        } else {
          res.statusCode = 500;
          res.end("oops");
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  it("sends the key as a bearer token and maps errors", async () => {
    const api = new HttpBridgeApi(url, "secret-key");
    assert.equal(
      (await api.heartbeat({ agentVersion: "1", tallyReachable: true })).company,
      COMPANY,
    );
    assert.deepEqual(await api.claim(5), []);
    await api.report({ jobId: "j", outcome: "created" });
    await api.importSnapshot({ stockItems: [], debtors: [] });
    assert.deepEqual(seen.at(-1), {
      path: "/api/bridge/import",
      auth: "Bearer secret-key",
      body: { stockItems: [], debtors: [] },
    });
    await assert.rejects(
      () => api.masters({ ledgers: [], stockItems: [], units: [] }),
      (e: BridgeHttpError) => e.status === 401 && e.message === "Bad bridge key",
    );
    assert.equal(seen[0]?.auth, "Bearer secret-key");
    assert.deepEqual(seen[1]?.body, { max: 5 });
    const broken = new HttpBridgeApi(url.replace(/\/$/, "/nope"), "k");
    await assert.rejects(
      () => broken.claim(1),
      (e: BridgeHttpError) => e.status === 500 && e.message === "HTTP 500",
    );
  });
});
