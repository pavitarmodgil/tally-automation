/**
 * `npm run demo` — the whole product offline, with no accounts and no .env:
 * in-memory MongoDB (replica set), fake TallyPrime, in-process bridge, WhatsApp
 * simulator, and fictional seed data. Refused when NODE_ENV=production.
 *
 * `npm run demo -- --fresh` starts with no data at all, to try the first-run setup.
 *
 * `npm run demo -- --masters <file.json>` (implies --fresh) loads the fake Tally with
 * your own company's masters (a FakeTallyMasters JSON: company, ledgers, stockItems,
 * units, voucherTypes, debtors), so Catalog → Import from Tally pulls in your real
 * items and customers. Still offline: vouchers go to the fake Tally, never a real one.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  REPO_ROOT,
  createLogger,
  issueOrderLink,
  parseConfig,
  setupCode,
  startServer,
} from "@tally/api";
import { startFakeTally } from "@tally/fake-tally";
import { DEMO_USERS, demoTallyMasters, seedDemo } from "./seed-demo.ts";

if (process.env.NODE_ENV === "production") {
  console.error("npm run demo is refused when NODE_ENV=production.");
  process.exit(1);
}

const port = Number(process.env.DEMO_PORT ?? 4000);
const webDist = path.join(REPO_ROOT, "apps/web/dist");

if (!existsSync(path.join(webDist, "index.html")) || process.argv.includes("--rebuild")) {
  console.log("Building the web app (first run only)…");
  const build = spawnSync("npm", ["run", "build", "-w", "@tally/web"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

console.log("Starting in-memory MongoDB…");
const mongo = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: "wiredTiger" },
});
const tally = await startFakeTally();

const mastersArg = process.argv.indexOf("--masters");
const mastersFile = mastersArg >= 0 ? process.argv[mastersArg + 1] : undefined;
if (mastersArg >= 0 && !mastersFile) {
  console.error("--masters needs a JSON file path.");
  process.exit(1);
}
if (mastersFile) {
  Object.assign(tally.masters, JSON.parse(readFileSync(mastersFile, "utf8")));
  console.log(
    `Fake Tally loaded with "${tally.masters.company}": ${tally.masters.stockItems.length} items, ${tally.masters.debtors?.length ?? 0} debtors.`,
  );
}
const fresh = process.argv.includes("--fresh") || Boolean(mastersFile);

const config = parseConfig({
  NODE_ENV: "development",
  PORT: String(port),
  HOST: "127.0.0.1",
  PUBLIC_BASE_URL: `http://localhost:${port}`,
  MONGO_URI: mongo.getUri(),
  MONGO_DB_NAME: "tally_automation_demo",
  APP_SECRET: "demo-only-secret-never-used-in-production-0001",
  DEMO_MODE: "true",
  ACCOUNTING_MODE: "tally",
  TALLY_TRANSPORT: "direct",
  TALLY_URL: tally.url,
  WHATSAPP_PROVIDER: "simulator",
  WEB_DIST_DIR: webDist,
  LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
  SCHEDULER_INTERVAL_MS: "5000",
});

const running = await startServer(config, { logger: createLogger(config.LOG_LEVEL) });
if (fresh) {
  // No users, no catalog: the admin page opens the first-run setup.
  console.log(`
  Tally Automation is running with NO data (first-run setup)

  Admin          ${config.PUBLIC_BASE_URL}/admin
  Setup code     ${setupCode(config.APP_SECRET)}
  Fake Tally     ${tally.url} (company "${tally.masters.company}", for Settings → Accounting)

  Press Ctrl+C to stop. All data is in memory and disappears on exit.
`);
} else {
  console.log("Loading fictional demo data…");
  const seeded = await seedDemo(running.ctx);
  // The fake Tally knows exactly the demo company's masters (like a set-up Tally company would).
  Object.assign(
    tally.masters,
    demoTallyMasters(seeded.ledgerNames, Object.values(seeded.customers)),
  );
  const link = await issueOrderLink(
    running.ctx,
    { kind: "system", id: "demo", name: "Demo" },
    seeded.customers.sunrise!,
  );
  const pad = (s: string) => s.padEnd(10);

  console.log(`
    Tally Automation demo is running (offline; nothing leaves this machine)

    Admin          ${config.PUBLIC_BASE_URL}/admin
  ${DEMO_USERS.map((u) => `                 ${pad(u.username)} / ${u.password}   (${u.name})`).join("\n")}
    Customer link  ${link.url}
                   (Sunrise Bakery; or use Admin → WhatsApp simulator and send "order" from +91 90000 00001)
    Fake Tally     ${tally.url}

    Press Ctrl+C to stop. All data is in memory and disappears on exit.
  `);
}

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await running.close();
  await tally.close();
  await mongo.stop();
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
