import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import { rotateBridgeKey } from "../../apps/api/src/services/sync.ts";
import { startTestServer, type TestServer } from "../../apps/api/test/helpers.ts";
import { packageBridge } from "../package-bridge.ts";
import { demoTallyMasters, seedDemo } from "../seed-demo.ts";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)));

describe("packaged Tally Bridge (dist/tally-bridge)", () => {
  let dir: string;
  let tally: FakeTally;
  let t: TestServer;
  let child: ChildProcess | undefined;
  let key = "";
  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "tally-bridge-"));
    packageBridge(dir);
  });
  after(async () => {
    child?.kill();
    await t?.close();
    await tally?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is plain JavaScript with no dependencies, and refuses to start without settings", () => {
    const all = files(dir);
    assert.equal(all.filter((f) => f.endsWith(".ts")).length, 0);
    assert.ok(all.includes(path.join("bridge", "main.js")));
    assert.ok(all.includes(".env.example") && all.includes("start-bridge.cmd"));
    for (const s of ["install-service", "uninstall-service", "install-task", "uninstall-task"])
      assert.ok(all.includes(path.join("scripts", `${s}.ps1`)), `scripts/${s}.ps1`);
    assert.ok(!all.some((f) => f.includes("node_modules")));
    const run = spawnSync(process.execPath, [path.join(dir, "bridge", "main.js")], {
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
      encoding: "utf8",
    });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /Set BRIDGE_API_URL and BRIDGE_KEY/);
  });

  it("runs as its own process and posts the approved orders into Tally exactly once", async () => {
    tally = await startFakeTally();
    t = await startTestServer({ ACCOUNTING_MODE: "tally", TALLY_TRANSPORT: "bridge" });
    const seeded = await seedDemo(t.ctx);
    Object.assign(tally.masters, demoTallyMasters(seeded.ledgerNames));
    const queued = await t.ctx.col.syncJobs.countDocuments({ state: "queued" });
    assert.ok(queued >= 6, "the demo seed queues sales and receipt vouchers");
    key = await rotateBridgeKey(t.ctx, { kind: "system", id: "test", name: "Test" });
    child = spawn(process.execPath, [path.join(dir, "bridge", "main.js")], {
      env: {
        PATH: process.env.PATH ?? "",
        SystemRoot: process.env.SystemRoot ?? "",
        BRIDGE_API_URL: t.url,
        BRIDGE_KEY: key,
        TALLY_URL: tally.url,
        BRIDGE_POLL_MS: "100",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout?.on("data", (b: Buffer) => (output += b.toString()));
    child.stderr?.on("data", (b: Buffer) => (output += b.toString()));
    // The demo seed has one voucher that Tally rejects on purpose (Corner Kirana's mistyped
    // ledger name); every other queued voucher must be posted exactly once.
    const done = () => t.ctx.col.syncJobs.countDocuments({ state: { $in: ["synced", "failed"] } });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if ((await done()) === queued) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const states = (await t.ctx.col.syncJobs.find().toArray()).map(
      (j) => `${j.docNumber} ${j.state} ${j.nextAttemptAt.toISOString()} ${j.hint ?? ""}`,
    );
    assert.equal(await done(), queued, `bridge output:\n${output}\njobs:\n${states.join("\n")}`);
    const failed = await t.ctx.col.syncJobs.find({ state: "failed" }).toArray();
    assert.equal(failed.length, 1);
    assert.match(failed[0]!.hint ?? "", /Corner Kirana Stores/);
    assert.equal(tally.vouchers.length, queued - 1, "one voucher per job, no duplicates");
    const bridge = await t.ctx.col.bridge.findOne({ _id: "bridge" });
    assert.equal(bridge?.tallyReachable, true);
    assert.match(output, /Tally Bridge \d/);
  });

  it("--check reports each part in plain words and exits 0 or 1", async () => {
    const check = (env: Record<string, string>) =>
      new Promise<{ code: number | null; out: string }>((resolve) => {
        const p = spawn(process.execPath, [path.join(dir, "bridge", "main.js"), "--check"], {
          env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        p.stdout?.on("data", (b: Buffer) => (out += b.toString()));
        p.stderr?.on("data", (b: Buffer) => (out += b.toString()));
        p.on("exit", (code) => resolve({ code, out }));
      });
    const ok = await check({ BRIDGE_API_URL: t.url, BRIDGE_KEY: key, TALLY_URL: tally.url });
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /OK\s+App answers at/);
    assert.match(ok.out, /OK\s+Bridge key accepted \(company in the app: "Demo Frozen Foods"\)/);
    assert.match(ok.out, /OK\s+Company "Demo Frozen Foods" is open in Tally/);
    assert.match(ok.out, /All good\./);
    const bad = await check({ BRIDGE_API_URL: t.url, BRIDGE_KEY: "wrong", TALLY_URL: tally.url });
    assert.equal(bad.code, 1);
    assert.match(bad.out, /FAIL\s+The app rejected the bridge key/);
  });
});
