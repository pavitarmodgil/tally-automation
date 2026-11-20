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
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_VERSION, startAgent } from "./agent.ts";
import { HttpBridgeApi } from "./http-api.ts";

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

const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
log(`Tally Bridge ${AGENT_VERSION}: ${tallyUrl} → ${apiUrl}`);
const agent = startAgent({ api: new HttpBridgeApi(apiUrl, key), tallyUrl, intervalMs, log });
const stop = async () => {
  log("Stopping…");
  await agent.stop();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
