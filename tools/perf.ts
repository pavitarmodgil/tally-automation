/**
 * `npm run perf` — performance fixture: 500 items, 200 customers, 5,000 orders.
 *
 * Builds the fixture through the real service layer (pricing, transactions, gapless
 * invoice numbers, sync jobs) in an in-memory MongoDB replica set, then times the
 * HTTP endpoints people actually wait on. Prints a Markdown report.
 *
 * Numbers depend on the machine; the report says which one. In-memory MongoDB on the
 * same host means no network latency; a hosted database adds its round-trip time to
 * every query. WhatsApp is the simulator (no network); Tally sync uses the bridge
 * transport with no bridge running, so approvals only queue jobs.
 */
import os from "node:os";
import { parseArgs } from "node:util";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  approveOrder,
  createCustomer,
  createItem,
  createLogger,
  issueOrderLink,
  parseConfig,
  placeCustomerOrder,
  setFulfilment,
  startServer,
  type Actor,
  type AppContext,
  type CustomerDoc,
  type ItemDoc,
} from "@tally/api";
import { DEMO_USERS, fictionalGstin, seedDemo } from "./seed-demo.ts";

if (process.env.NODE_ENV === "production") {
  console.error("npm run perf is refused when NODE_ENV=production.");
  process.exit(1);
}

const { values: args } = parseArgs({
  options: {
    items: { type: "string", default: "500" },
    customers: { type: "string", default: "200" },
    orders: { type: "string", default: "5000" },
    samples: { type: "string", default: "30" },
  },
});
const TARGET = {
  items: Number(args.items),
  customers: Number(args.customers),
  orders: Number(args.orders),
};
const SAMPLES = Number(args.samples);

/** Small deterministic PRNG so every run builds the same fixture. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261120);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

const ms = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;
function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!;
  return { median: q(0.5), p95: q(0.95), max: s[s.length - 1]! };
}
const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));

console.log("Starting in-memory MongoDB…");
const mongo = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: "wiredTiger" },
});
const config = parseConfig({
  NODE_ENV: "development",
  PORT: "0",
  HOST: "127.0.0.1",
  PUBLIC_BASE_URL: "http://localhost:4100",
  MONGO_URI: mongo.getUri(),
  MONGO_DB_NAME: "tally_automation_perf",
  APP_SECRET: "perf-only-secret-never-used-in-production-0001",
  DEMO_MODE: "true",
  ACCOUNTING_MODE: "tally",
  TALLY_TRANSPORT: "bridge",
  WHATSAPP_PROVIDER: "simulator",
  LOG_LEVEL: "error",
  SCHEDULER_INTERVAL_MS: "3600000",
});
const running = await startServer(config, { logger: createLogger("error") });
const ctx: AppContext = running.ctx;
const base = running.url;
// The CSRF guard compares Origin with PUBLIC_BASE_URL.
const ORIGIN = config.PUBLIC_BASE_URL;
const system: Actor = { kind: "system", id: "perf", name: "Perf fixture" };

const build: Array<[string, number, number]> = [];
async function phase<T>(label: string, count: number, fn: () => Promise<T>): Promise<T> {
  const t = process.hrtime.bigint();
  const out = await fn();
  build.push([label, count, ms(t)]);
  return out;
}

console.log("Building the fixture…");
await phase("Demo seed (users, settings, 12 items, 6 customers, 8 orders)", 1, () => seedDemo(ctx));
const categories = await ctx.col.categories.find().toArray();
const items: ItemDoc[] = await ctx.col.items.find().toArray();
const UNITS = ["pcs", "PKT", "box", "kg"] as const;
const GST = [0, 500, 1200, 1800] as const;
await phase(`Items via createItem (to ${TARGET.items})`, TARGET.items - items.length, async () => {
  for (let i = items.length; i < TARGET.items; i++) {
    const step = pick([1, 1, 1, 6, 12]);
    items.push(
      await createItem(ctx, system, {
        tallyName: `Perf_Item_${String(i).padStart(4, "0")}`,
        displayName: `Perf item ${i} ${pick(["Kulfi", "Cone", "Cup", "Bar", "Tub", "Snack"])}`,
        categoryId: pick(categories)._id,
        aliases: [],
        hsn: "2105",
        gstRateBp: pick(GST),
        unit: pick(UNITS),
        moq: step,
        step,
        basePricePaise: int(10, 900) * 100 + pick([0, 50]),
        active: true,
        outOfStock: rand() < 0.03,
        sortOrder: i,
      }),
    );
  }
});
const customers: CustomerDoc[] = await ctx.col.customers.find().toArray();
await phase(
  `Customers via createCustomer (to ${TARGET.customers})`,
  TARGET.customers - customers.length,
  async () => {
    for (let i = customers.length; i < TARGET.customers; i++) {
      const registered = rand() < 0.6;
      const state = rand() < 0.85 ? "27" : pick(["29", "24", "07"]);
      const pan = `AAFCP${String(1000 + i).padStart(4, "0")}${String.fromCharCode(65 + (i % 26))}`;
      customers.push(
        await createCustomer(ctx, system, {
          displayName: `Perf Customer ${i}`,
          tallyLedgerName: `Perf Customer ${i}`,
          phones: [`+9190000${String(10000 + i).padStart(5, "0")}`],
          ...(registered ? { gstin: fictionalGstin(state, pan) } : { stateCode: state }),
          creditDays: pick([0, 7, 15, 30]),
          creditHold: false,
          openingBalancePaise: 0,
          optedOut: false,
          active: true,
        }),
      );
    }
  },
);
const sellable = items.filter((i) => i.active && !i.outOfStock);
const existingOrders = await ctx.col.orders.countDocuments();
const desk = await ctx.col.users.findOne({ username: "desk" });
if (!desk) throw new Error("demo seed has no desk user");
const deskActor: Actor = { kind: "staff", id: desk._id, name: desk.name, role: desk.role };
const toPlace = TARGET.orders - existingOrders;
let approved = 0;
await phase(
  `Orders via placeCustomerOrder + approveOrder (to ${TARGET.orders}, ~85% approved)`,
  toPlace,
  async () => {
    for (let n = 0; n < toPlace; n++) {
      // Spread over the last 180 days, oldest first, so invoice numbers stay in date order.
      const ago = 180 - Math.floor((n / toPlace) * 180);
      const at = { ...ctx, clock: { now: () => new Date(Date.now() - ago * 86_400_000) } };
      const lines = new Map<string, number>();
      let value = 0;
      // 2–8 lines, and always above the demo's ₹500 minimum order value (₹700 before tax).
      for (let k = int(2, 8); k > 0 || value < 70_000; k--) {
        const it = pick(sellable);
        const qty = it.moq * int(1, 6);
        value += (qty - (lines.get(it._id) ?? 0)) * it.basePricePaise;
        lines.set(it._id, qty);
      }
      const { order } = await placeCustomerOrder(at, pick(customers), {
        lines: [...lines].map(([itemId, qty]) => ({ itemId, qty })),
        source: "web",
      });
      if (n >= toPlace - 40 || rand() < 0.15) continue; // the newest stay in review
      await approveOrder(at, deskActor, order._id);
      approved++;
      if (ago > 3 && rand() < 0.7) {
        await setFulfilment(at, deskActor, order._id, "dispatched");
        await setFulfilment(at, deskActor, order._id, "delivered");
      }
    }
  },
);
const counts = {
  items: await ctx.col.items.countDocuments(),
  customers: await ctx.col.customers.countDocuments(),
  orders: await ctx.col.orders.countDocuments(),
  syncJobs: await ctx.col.syncJobs.countDocuments(),
};

// ── HTTP timings ───────────────────────────────────────────────────────────────
type Jar = { cookie: string };
async function call(jar: Jar, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: {
      cookie: jar.cookie,
      origin: ORIGIN,
      "x-requested-with": "tally-app",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get("set-cookie");
  if (set) jar.cookie = set.split(";")[0]!;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
  return { text, size: text.length };
}
const timings: Array<[string, ReturnType<typeof stats>, number]> = [];
async function time(label: string, fn: () => Promise<{ size: number }>) {
  await fn(); // warm-up
  const xs: number[] = [];
  let size = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const t = process.hrtime.bigint();
    size = (await fn()).size;
    xs.push(ms(t));
  }
  timings.push([label, stats(xs), size]);
}

console.log("Timing endpoints…");
const owner = DEMO_USERS.find((u) => u.username === "owner")!;
const staff: Jar = { cookie: "" };
await call(staff, "POST", "/api/admin/login", {
  username: owner.username,
  password: owner.password,
});
const someCustomer = customers[customers.length - 1]!;
const link = await issueOrderLink(ctx, system, someCustomer);
const shopper: Jar = { cookie: "" };
await call(shopper, "POST", "/api/c/session", { token: link.url.split("/o/")[1] });
const cartLines = sellable.slice(0, 10).map((i) => ({ itemId: i._id, qty: i.moq }));
const review = JSON.parse((await call(staff, "GET", "/api/admin/orders?tab=review&limit=50")).text)
  .orders as Array<{ id: string }>;
const anyOrder = JSON.parse((await call(staff, "GET", "/api/admin/orders?tab=all&limit=1")).text)
  .orders[0] as { id: string };
const today = new Date().toISOString().slice(0, 10);

await time(`Customer: catalog (${counts.items} items, customer prices)`, () =>
  call(shopper, "GET", "/api/c/catalog"),
);
await time("Customer: quote, 10 lines", () =>
  call(shopper, "POST", "/api/c/quote", { lines: cartLines }),
);
await time("Customer: my orders", () => call(shopper, "GET", "/api/c/orders"));
await time("Customer: account (balance, ageing, invoices)", () =>
  call(shopper, "GET", "/api/c/account"),
);
const { fingerprint } = JSON.parse(
  (await call(shopper, "POST", "/api/c/quote", { lines: cartLines })).text,
).quote as { fingerprint: string };
let placed = 0;
await time("Customer: place order, 10 lines", async () => {
  placed++;
  return call(shopper, "POST", "/api/c/orders", {
    lines: cartLines,
    fingerprint,
    idempotencyKey: `perf-${placed}-${Date.now()}`,
  });
});
await time("Admin: inbox dashboard", () => call(staff, "GET", "/api/admin/dashboard"));
await time("Admin: orders, All tab, first 50", () =>
  call(staff, "GET", "/api/admin/orders?tab=all&limit=50"),
);
await time("Admin: orders, To review tab", () =>
  call(staff, "GET", "/api/admin/orders?tab=review&limit=50"),
);
await time("Admin: orders, search by customer name", () =>
  call(staff, "GET", "/api/admin/orders?tab=all&limit=50&search=Perf%20Customer%2012"),
);
await time("Admin: order detail", () => call(staff, "GET", `/api/admin/orders/${anyOrder.id}`));
await time(`Admin: collections (balances + ageing, ${counts.customers} customers)`, () =>
  call(staff, "GET", "/api/admin/collections"),
);
await time("Admin: customers list", () => call(staff, "GET", "/api/admin/customers"));
await time(`Admin: catalog list (${counts.items} items)`, () =>
  call(staff, "GET", "/api/admin/items"),
);
await time("Admin: picking summary", () => call(staff, "GET", `/api/admin/picking?date=${today}`));
await time("Admin: accounting sync overview", () => call(staff, "GET", "/api/admin/sync"));
await time("Admin: customers CSV export", () =>
  call(staff, "GET", "/api/admin/customers/export.csv"),
);
await time("Admin: invoice HTML", () =>
  call(staff, "GET", `/api/admin/orders/${anyOrder.id}/invoice`),
);
await time("Admin: invoice PDF", () =>
  call(staff, "GET", `/api/admin/orders/${anyOrder.id}/invoice.pdf`),
);
let next = 0;
await time("Admin: approve one order (transaction + invoice number + sync job)", () =>
  call(staff, "POST", `/api/admin/orders/${review[next++]!.id}/approve`),
);

// ── Report ─────────────────────────────────────────────────────────────────────
const cpu = os.cpus()[0]?.model.trim() ?? "unknown CPU";
console.log(`
## Perf fixture results

Machine: ${cpu} (${os.cpus().length} threads), ${Math.round(os.totalmem() / 2 ** 30)} GB RAM, ${os.platform()} ${os.release()}, Node ${process.version}.
Database: MongoDB in memory on the same machine (no network latency). ${SAMPLES} timed requests per row after one warm-up.

Fixture: ${counts.items} items, ${counts.customers} customers, ${counts.orders} orders (${approved} approved here), ${counts.syncJobs} sync jobs.

| Build step | Count | Total | Per record |
|---|---:|---:|---:|
${build.map(([l, c, t]) => `| ${l} | ${c} | ${(t / 1000).toFixed(1)} s | ${c > 1 ? `${fmt(t / c)} ms` : "—"} |`).join("\n")}

| Request | Median | p95 | Max | Response size |
|---|---:|---:|---:|---:|
${timings.map(([l, s, size]) => `| ${l} | ${fmt(s.median)} ms | ${fmt(s.p95)} ms | ${fmt(s.max)} ms | ${(size / 1024).toFixed(1)} kB |`).join("\n")}
`);

await running.close();
await mongo.stop();
process.exit(0);
