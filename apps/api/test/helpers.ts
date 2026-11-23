import { randomUUID } from "node:crypto";
import type { Role } from "@tally/core";
import { parseConfig, type Config } from "../src/config.ts";
import type { AppContext, Clock } from "../src/context.ts";
import type { Actor, CustomerDoc, ItemDoc, UserDoc } from "../src/db/collections.ts";
import { createLogger } from "../src/logger.ts";
import { startServer, type RunningServer, type StartOptions } from "../src/server.ts";
import {
  createItem,
  createPriceList,
  setListPrices,
  upsertCategory,
} from "../src/services/catalog.ts";
import { createCustomer } from "../src/services/customers.ts";
import { updateSettings } from "../src/services/settings.ts";
import { createUser } from "../src/services/users.ts";

export type TestServer = RunningServer;

export function testConfig(overrides: Record<string, string> = {}): Config {
  const uri = process.env.TEST_MONGO_URI;
  if (!uri) throw new Error("TEST_MONGO_URI not set; run tests through `npm test` (global setup)");
  return parseConfig({
    NODE_ENV: "test",
    PORT: "0",
    HOST: "127.0.0.1",
    PUBLIC_BASE_URL: "http://localhost:5173",
    MONGO_URI: uri,
    MONGO_DB_NAME: `t_${randomUUID().replaceAll("-", "").slice(0, 20)}`,
    APP_SECRET: "test-secret-test-secret-test-secret-0123",
    LOG_LEVEL: "silent",
    WHATSAPP_PROVIDER: "simulator",
    WEB_DIST_DIR: "does-not-exist",
    SCHEDULER_INTERVAL_MS: "0",
    ...overrides,
  });
}

export async function startTestServer(
  overrides: Record<string, string> = {},
  options: StartOptions = {},
): Promise<TestServer> {
  const config = testConfig(overrides);
  return startServer(config, { logger: createLogger("silent"), ...options });
}

/** A clock tests can move. */
export class TestClock implements Clock {
  #t: number;
  constructor(iso = "2026-03-10T05:30:00Z") {
    this.#t = new Date(iso).getTime();
  }
  now(): Date {
    return new Date(this.#t);
  }
  set(iso: string): void {
    this.#t = new Date(iso).getTime();
  }
  advance(ms: number): void {
    this.#t += ms;
  }
}

/** Parse a JSON response body for assertions. Tests assert on shape, so `any` is deliberate. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function json(res: Response): Promise<any> {
  return res.json();
}

export interface Reply {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
  text: string;
}

/** A browser-like client: keeps cookies, sends the CSRF header and Origin. */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly base: string;
  origin: string | null = "http://localhost:5173";
  csrfHeader = true;
  readonly extraHeaders: Record<string, string> = {};

  constructor(base: string) {
    this.base = base;
  }

  async request(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = { ...this.extraHeaders };
    if (this.cookies.size)
      headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (method !== "GET") {
      if (this.csrfHeader) headers["x-requested-with"] = "tally-app";
      if (this.origin) headers.origin = this.origin;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(this.base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq);
      const value = pair!.slice(eq + 1);
      if (!value || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    // Event streams never end: report the status and close (stream tests read them directly).
    if (res.headers.get("content-type")?.startsWith("text/event-stream")) {
      await res.body?.cancel();
      return { status: res.status, body: undefined, headers: res.headers, text: "" };
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    return { status: res.status, body: parsed, headers: res.headers, text };
  }
  get(path: string) {
    return this.request("GET", path);
  }
  post(path: string, body: unknown = {}) {
    return this.request("POST", path, body);
  }
  patch(path: string, body: unknown) {
    return this.request("PATCH", path, body);
  }
  put(path: string, body: unknown) {
    return this.request("PUT", path, body);
  }
  delete(path: string) {
    return this.request("DELETE", path);
  }
}

export const SYSTEM: Actor = { kind: "system", id: "test", name: "Test setup" };
export const PASSWORD = "correct horse battery";

export interface Seed {
  users: Record<Role, UserDoc>;
  customers: { sunrise: CustomerDoc; mysore: CustomerDoc; corner: CustomerDoc };
  items: { kulfi: ItemDoc; vanilla: ItemDoc; fries: ItemDoc; oos: ItemDoc };
  priceListId: string;
}

/** Fictional demo-like data: Maharashtra distributor, one Karnataka (inter-state) customer. */
export async function seed(ctx: AppContext): Promise<Seed> {
  await updateSettings(ctx, SYSTEM, {
    business: {
      name: "Demo Frozen Foods",
      initials: "DF",
      stateCode: "27",
      gstin: "27AAPFU0939F1ZV",
      address: "Pune",
      whatsappNumber: "+919000000099",
    },
    collections: { upiVpa: "demofrozen@okaxis", upiPayeeName: "Demo Frozen Foods" },
    accounting: { company: "Demo Frozen Foods" },
  });
  const users = {} as Record<Role, UserDoc>;
  for (const role of ["owner", "manager", "staff", "salesman"] as const) {
    users[role] = await createUser(
      ctx,
      SYSTEM,
      { username: role, name: `Test ${role}`, role, password: PASSWORD },
      { logN: 10 },
    );
  }
  const cat = await upsertCategory(ctx, SYSTEM, null, { name: "Kulfi", sortOrder: 1 });
  const base = {
    aliases: [],
    hsn: "2105",
    gstRateBp: 500,
    moq: 1,
    step: 1,
    active: true,
    outOfStock: false,
    sortOrder: 0,
  };
  const kulfi = await createItem(ctx, SYSTEM, {
    ...base,
    tallyName: "Kulfi_Punjabi_60ml",
    displayName: "Punjabi Kulfi 60 ml",
    categoryId: cat._id,
    unit: "pcs",
    packSize: 24,
    packLabel: "peti",
    moq: 2,
    step: 2,
    basePricePaise: 2500,
    aliases: ["kulfi"],
  });
  const vanilla = await createItem(ctx, SYSTEM, {
    ...base,
    tallyName: "Vanilla_750ml_Combo",
    displayName: "Vanilla Ice Cream 750 ml",
    unit: "pcs",
    basePricePaise: 7515,
  });
  const fries = await createItem(ctx, SYSTEM, {
    ...base,
    tallyName: "FrenchFries_2.5Kg",
    displayName: "French Fries 2.5 kg",
    unit: "PKT",
    hsn: "2004",
    gstRateBp: 1200,
    basePricePaise: 11429,
  });
  const oos = await createItem(ctx, SYSTEM, {
    ...base,
    tallyName: "Mango_Kulfi",
    displayName: "Mango Kulfi",
    unit: "pcs",
    basePricePaise: 3000,
    outOfStock: true,
  });
  const list = await createPriceList(ctx, SYSTEM, "HoReCa");
  await setListPrices(ctx, SYSTEM, list._id, { [vanilla._id]: 7000 });
  const sunrise = await createCustomer(ctx, SYSTEM, {
    displayName: "Sunrise Bakery",
    tallyLedgerName: "Sunrise Bakery",
    phones: ["+919000000001"],
    stateCode: "27",
    creditDays: 15,
    creditHold: false,
    openingBalancePaise: 0,
    optedOut: false,
    active: true,
    priceListId: list._id,
  });
  const mysore = await createCustomer(ctx, SYSTEM, {
    displayName: "Mysore Cafe",
    tallyLedgerName: "Mysore Cafe",
    phones: ["+919000000002"],
    gstin: "29AABCU9603R1ZJ",
    creditDays: 30,
    creditHold: false,
    openingBalancePaise: 0,
    optedOut: false,
    active: true,
  }).catch(async () =>
    createCustomer(ctx, SYSTEM, {
      displayName: "Mysore Cafe",
      tallyLedgerName: "Mysore Cafe",
      phones: ["+919000000002"],
      stateCode: "29",
      creditDays: 30,
      creditHold: false,
      openingBalancePaise: 0,
      optedOut: false,
      active: true,
    }),
  );
  const corner = await createCustomer(ctx, SYSTEM, {
    displayName: "Corner Kirana",
    tallyLedgerName: "Corner Kirana",
    phones: ["+919000000003"],
    stateCode: "27",
    creditDays: 7,
    creditHold: true,
    openingBalancePaise: 50000,
    optedOut: false,
    active: true,
    salesmanId: users.salesman._id,
  });
  return {
    users,
    customers: { sunrise, mysore, corner },
    items: { kulfi, vanilla, fries, oos },
    priceListId: list._id,
  };
}

export async function loginAs(t: TestServer, role: Role): Promise<Client> {
  const c = new Client(t.url);
  const r = await c.post("/api/admin/login", { username: role, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login ${role} failed: ${r.status} ${r.text}`);
  return c;
}
