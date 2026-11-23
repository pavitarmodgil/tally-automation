import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { MongoRateLimitStore } from "../src/http/rate-limit.ts";
import { Client, startTestServer, type TestServer } from "./helpers.ts";

/** Two app instances on one database, like two containers behind a load balancer. */
async function pair(store: "memory" | "mongo"): Promise<[TestServer, TestServer]> {
  const db = `t_rl_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const env = { MONGO_DB_NAME: db, RATE_LIMIT_STORE: store };
  return [await startTestServer(env), await startTestServer(env)];
}

// The setup-claim limiter allows 10 tries per 15 minutes per address; a wrong code costs nothing.
const claim = (t: TestServer) =>
  new Client(t.url).post("/api/admin/setup/claim", {
    code: "WRONG-CODE-0000",
    businessName: "X",
    name: "X",
    username: "xxx",
    password: "x".repeat(12),
  });

describe("rate limits across instances (V-2.8)", () => {
  const servers: TestServer[] = [];
  after(async () => {
    for (const s of servers) await s.close();
  });

  it("RATE_LIMIT_STORE=mongo: both instances count against one limit", async () => {
    const [a, b] = await pair("mongo");
    servers.push(a, b);
    for (let i = 0; i < 5; i++) assert.equal((await claim(a)).status, 403);
    for (let i = 0; i < 5; i++) assert.equal((await claim(b)).status, 403);
    const eleventh = await claim(a);
    assert.equal(eleventh.status, 429);
    assert.equal(eleventh.body.error.code, "RATE_LIMITED");
    assert.ok(eleventh.headers.get("ratelimit"), "draft-8 RateLimit header");
    assert.equal((await claim(b)).status, 429);
    const doc = await a.ctx.col.rateLimits.findOne({ _id: { $regex: "^setup-claim:" } });
    assert.equal(doc?.hits, 12);
  });

  it("RATE_LIMIT_STORE=memory (default): each instance counts on its own", async () => {
    const [a, b] = await pair("memory");
    servers.push(a, b);
    for (let i = 0; i < 5; i++) await claim(a);
    for (let i = 0; i < 5; i++) await claim(b);
    assert.equal((await claim(a)).status, 403, "the 6th on this instance is still allowed");
    assert.equal(await a.ctx.col.rateLimits.countDocuments(), 0);
  });

  it("the store counts, opens a new window when the old one ends, and resets", async () => {
    const t = servers[0]!;
    const store = new MongoRateLimitStore(t.ctx.col.rateLimits, "unit");
    store.init({ windowMs: 60_000 } as never);
    assert.equal(await store.get("k"), undefined);
    assert.equal((await store.increment("k")).totalHits, 1);
    const second = await store.increment("k");
    assert.equal(second.totalHits, 2);
    assert.ok(second.resetTime && second.resetTime.getTime() > Date.now() + 50_000);
    await store.decrement("k");
    assert.equal((await store.get("k"))?.totalHits, 1);
    // The window has ended: the next hit starts again at 1 with a new reset time.
    await t.ctx.col.rateLimits.updateOne(
      { _id: "unit:k" },
      { $set: { resetTime: new Date(Date.now() - 1) } },
    );
    assert.equal(await store.get("k"), undefined);
    assert.equal((await store.increment("k")).totalHits, 1);
    await store.resetKey("k");
    assert.equal(await t.ctx.col.rateLimits.countDocuments({ _id: "unit:k" }), 0);
    await store.decrement("never-seen"); // no negative counters, no error
    assert.equal(await t.ctx.col.rateLimits.countDocuments({ _id: "unit:never-seen" }), 0);
  });
});
