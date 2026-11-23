import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { issueOrderLink } from "../src/services/links.ts";
import { approveOrder, placeCustomerOrder } from "../src/services/orders.ts";
import type { CustomerDoc } from "../src/db/collections.ts";
import {
  Client,
  SYSTEM,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

/** Reads an SSE response; `until` waits for an event matching the predicate. */
function stream(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  let buffer = "";
  let done = false;
  void (async () => {
    for (;;) {
      const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let i: number;
      while ((i = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event && data)
          events.push({ event, data: JSON.parse(data) as Record<string, unknown> });
      }
    }
    done = true;
  })();
  return {
    events,
    async until(pred: (e: (typeof events)[number]) => boolean, ms = 3000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = events.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`no matching event in ${ms} ms; got ${JSON.stringify(events)}`);
    },
    close: () => reader.cancel().catch(() => undefined),
    get done() {
      return done;
    },
  };
}

async function open(c: Client, path: string) {
  const res = await fetch(c.base + path, {
    headers: { cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^text\/event-stream/);
  assert.match(res.headers.get("cache-control") ?? "", /no-transform/);
  return stream(res);
}

describe("live updates (server-sent events)", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
  });
  after(() => t.close());

  const place = (customer: CustomerDoc) =>
    placeCustomerOrder(t.ctx, customer, {
      lines: [{ itemId: s.items.kulfi._id, qty: 24 }],
      source: "web",
    });

  it("staff get new orders, approvals and sync changes; a salesman only for their customers", async () => {
    const owner = await open(await loginAs(t, "owner"), "/api/admin/events");
    const salesman = await open(await loginAs(t, "salesman"), "/api/admin/events");
    const sunrise = await place(s.customers.sunrise);
    const corner = await place(s.customers.corner);
    const placed = await owner.until(
      (e) => e.event === "order.placed" && e.data.orderId === sunrise.order._id,
    );
    assert.match(String(placed.data.text), /^New order #\d+ from Sunrise Bakery \(₹/);
    await salesman.until((e) => e.event === "order.placed" && e.data.orderId === corner.order._id);
    await approveOrder(
      t.ctx,
      { kind: "staff", id: s.users.owner._id, name: "Owner", role: "owner" },
      sunrise.order._id,
    );
    await owner.until((e) => e.event === "order.approved" && e.data.orderId === sunrise.order._id);
    // A sync state change reaches staff (the job moves to "syncing" when a bridge claims it).
    const { claimJobs } = await import("../src/services/sync.ts");
    await claimJobs(t.ctx, "test-bridge", 5);
    await owner.until(
      (e) =>
        e.event === "sync.changed" &&
        e.data.orderId === sunrise.order._id &&
        e.data.state === "syncing",
    );
    await t.ctx.events.idle();
    assert.ok(
      !salesman.events.some((e) => e.data.orderId === sunrise.order._id),
      "the salesman never sees another salesman's or unassigned customers' orders",
    );
    await owner.close();
    await salesman.close();
  });

  it("a customer sees only their own orders; streams need a session", async () => {
    const c = new Client(t.url);
    const link = await issueOrderLink(t.ctx, SYSTEM, s.customers.mysore);
    assert.equal((await c.post("/api/c/session", { token: link.url.split("/o/")[1] })).status, 200);
    const mine = await open(c, "/api/c/events");
    const other = await place(s.customers.sunrise);
    const own = await place(s.customers.mysore);
    await mine.until((e) => e.event === "order.placed" && e.data.orderId === own.order._id);
    await t.ctx.events.idle();
    assert.ok(!mine.events.some((e) => e.data.orderId === other.order._id));
    assert.deepEqual(Object.keys(mine.events[0]!.data).sort(), ["orderId", "type"], "ids only");
    await mine.close();

    const anon = await fetch(`${t.url}/api/c/events`);
    assert.equal(anon.status, 401);
    const anonStaff = await fetch(`${t.url}/api/admin/events`);
    assert.equal(anonStaff.status, 401);
  });

  it("a closed stream stops listening", async () => {
    const before = t.ctx.events.listenerCount;
    const c = await loginAs(t, "owner");
    const st = await open(c, "/api/admin/events");
    assert.equal(t.ctx.events.listenerCount, before + 1);
    await st.close();
    const end = Date.now() + 2000;
    while (t.ctx.events.listenerCount !== before && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(t.ctx.events.listenerCount, before, "the server removed the listener");
    await place(s.customers.sunrise);
    await t.ctx.events.idle();
  });
});
