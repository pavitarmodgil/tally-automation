import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { startFakeTally, type FakeTally } from "@tally/fake-tally";
import { fileLogger, rotate, runCheck } from "../src/index.ts";

const KEY = "good-key";

describe("bridge --check", () => {
  let tally: FakeTally;
  let api: Server;
  let apiUrl = "";
  let company = "Demo Frozen Foods";
  before(async () => {
    tally = await startFakeTally({
      masters: { company: "Demo Frozen Foods", units: ["pcs", "PKT"] },
    });
    api = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/health") res.end('{"status":"ok"}');
      else if (req.url !== "/api/bridge/heartbeat") {
        res.statusCode = 404;
        res.end("{}");
      } else if (req.headers.authorization !== `Bearer ${KEY}`) {
        res.statusCode = 401;
        res.end('{"error":{"message":"Bridge key missing or wrong."}}');
      } else res.end(JSON.stringify({ company, wantMasters: false }));
    });
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  });
  after(async () => {
    await tally.close();
    await new Promise<void>((r) => api.close(() => r()));
  });

  const text = (r: Awaited<ReturnType<typeof runCheck>>) =>
    r.lines.map((l) => `${l.ok ? "OK" : "FAIL"} ${l.text}`);

  it("all good: app, key, Tally and the company", async () => {
    const r = await runCheck({ apiUrl, key: KEY, tallyUrl: tally.url });
    assert.equal(r.ok, true, text(r).join("\n"));
    assert.deepEqual(text(r), [
      `OK App answers at ${apiUrl}`,
      `OK Bridge key accepted (company in the app: "Demo Frozen Foods")`,
      `OK Tally answers at ${tally.url}`,
      `OK Company "Demo Frozen Foods" is open in Tally (2 units)`,
    ]);
  });

  it("names each problem: wrong key, Tally closed, wrong company, app down", async () => {
    const bad = await runCheck({ apiUrl, key: "wrong", tallyUrl: tally.url });
    assert.equal(bad.ok, false);
    assert.match(text(bad)[1]!, /^FAIL The app rejected the bridge key/);

    company = "Some Other Co";
    const wrongCo = await runCheck({ apiUrl, key: KEY, tallyUrl: tally.url });
    assert.match(text(wrongCo)[3]!, /^FAIL Tally did not list company "Some Other Co"/);
    company = "Demo Frozen Foods";

    tally.setMode("offline");
    const closed = await runCheck({ apiUrl, key: KEY, tallyUrl: tally.url, timeoutMs: 1_000 });
    tally.setMode("normal");
    assert.match(text(closed)[2]!, /^FAIL Tally does not answer at .*Open TallyPrime/);
    assert.equal(closed.lines.length, 3, "no company check without Tally");

    const down = await runCheck({
      apiUrl: "http://127.0.0.1:9",
      key: KEY,
      tallyUrl: tally.url,
      timeoutMs: 1_000,
    });
    assert.match(text(down)[0]!, /^FAIL Cannot reach the app at http:\/\/127\.0\.0\.1:9/);
    assert.equal(down.lines.length, 2, "app and Tally only");
  });
});

describe("bridge log file", () => {
  it("appends lines and rotates at the size limit, keeping only the newest files", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bridge-log-"));
    try {
      const file = path.join(dir, "logs", "bridge.log");
      const log = fileLogger(file, { maxBytes: 10, keep: 2 });
      for (let i = 1; i <= 7; i++) log(`line ${i} ........`); // 16 bytes each, over the 10-byte limit: one line per file
      assert.equal(readFileSync(file, "utf8"), "line 7 ........\n");
      assert.equal(readFileSync(`${file}.1`, "utf8"), "line 6 ........\n");
      assert.equal(readFileSync(`${file}.2`, "utf8"), "line 5 ........\n");
      assert.equal(existsSync(`${file}.3`), false, "older files are deleted");

      writeFileSync(path.join(dir, "x.log"), "a");
      rotate(path.join(dir, "x.log"), 1);
      assert.equal(readFileSync(path.join(dir, "x.log.1"), "utf8"), "a");
      assert.equal(existsSync(path.join(dir, "x.log")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
