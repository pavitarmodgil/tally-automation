#!/usr/bin/env node
/**
 * Tally Bridge agent. Install on the PC that runs TallyPrime (see
 * docs/ACCOUNTING_INTEGRATION.md for running it as a Windows service).
 *
 * Environment (or a .env file next to this package):
 *   BRIDGE_API_URL   https://orders.example.com   (the hosted app)
 *   BRIDGE_KEY       key from Settings → Tally bridge key (admin web app)
 *   TALLY_URL        http://127.0.0.1:9000        (TallyPrime HTTP server)
 *   BRIDGE_POLL_MS   5000
 *   BRIDGE_LOG_FILE  logs\bridge.log            (optional; or --log-file <path>)
 *
 *   node bridge/main.js --check    test the app, the key, Tally and the company, then exit
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_VERSION, startAgent } from "./agent.ts";
import { runCheck } from "./check.ts";
import { HttpBridgeApi } from "./http-api.ts";
import { fileLogger } from "./log.ts";

const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiUrl = process.env.BRIDGE_API_URL;
const key = process.env.BRIDGE_KEY;
const tallyUrl = process.env.TALLY_URL ?? "http://127.0.0.1:9000";
const intervalMs = Number(process.env.BRIDGE_POLL_MS ?? 5_000);

if (!apiUrl || !key) {
  console.error("Set BRIDGE_API_URL and BRIDGE_KEY (see apps/bridge/.env.example).");
  process.exit(2);
}
if (!apiUrl.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiUrl)) {
  console.error("BRIDGE_API_URL must use https:// (plain http is allowed only for localhost).");
  process.exit(2);
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

if (process.argv.includes("--check")) {
  console.log(`Tally Bridge ${AGENT_VERSION} check: ${tallyUrl} → ${apiUrl}`);
  const result = await runCheck({ apiUrl, key, tallyUrl });
  for (const line of result.lines) console.log(`  ${line.ok ? "OK  " : "FAIL"}  ${line.text}`);
  console.log(result.ok ? "All good." : "Fix the lines marked FAIL, then run --check again.");
  // Not process.exit(): on Windows that can abort while fetch's sockets close.
  process.exitCode = result.ok ? 0 : 1;
} else {
  const logFile = arg("--log-file") ?? process.env.BRIDGE_LOG_FILE;
  const toFile = logFile ? fileLogger(logFile) : undefined;
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}`;
    console.log(line);
    toFile?.(line);
  };
  log(
    `Tally Bridge ${AGENT_VERSION}: ${tallyUrl} → ${apiUrl}${logFile ? ` (log: ${logFile})` : ""}`,
  );
  const agent = startAgent({ api: new HttpBridgeApi(apiUrl, key), tallyUrl, intervalMs, log });
  const stop = async () => {
    log("Stopping…");
    await agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}
