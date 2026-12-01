import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PERMISSIONS, ROLES, can } from "@tally/core";
import type { RouteInfo } from "../src/http/guard.ts";
import {
  Client,
  PASSWORD,
  loginAs,
  seed,
  startTestServer,
  type Seed,
  type TestServer,
} from "./helpers.ts";

describe("staff auth, sessions and CSRF", () => {
  let t: TestServer;
  before(async () => {
    // One trusted proxy hop: X-Forwarded-For identifies the client (legacy B10).
    t = await startTestServer({ TRUST_PROXY_HOPS: "1" });
    await seed(t.ctx);
  });
  after(() => t.close());

  it("logs in with an httpOnly SameSite=Lax cookie and returns permissions", async () => {
    const c = new Client(t.url);
    const raw = await fetch(`${t.url}/api/admin/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-requested-with": "tally-app",
        origin: "http://localhost:5173",
      },
      body: JSON.stringify({ username: "staff", password: PASSWORD }),
    });
    const cookie = raw.headers.getSetCookie()[0] ?? "";
    assert.match(cookie, /^ta_s=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.doesNotMatch(cookie, /Secure/i, "not Secure outside production");
    const ok = await c.post("/api/admin/login", { username: "STAFF ", password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.role, "staff");
    assert.ok(ok.body.permissions.includes("orders.approve"));
    assert.ok(!ok.body.permissions.includes("settings.manage"));
    const me = await c.get("/api/admin/me");
    assert.equal(me.body.user.username, "staff");
    assert.equal(me.body.simulator, true);
  });

  it("stores only a hash of the session token", async () => {
    const c = await loginAs(t, "manager");
    const token = c.cookies.get("ta_s")!;
    assert.equal(await t.ctx.col.sessions.countDocuments({ _id: token }), 0);
    assert.equal((await t.ctx.col.sessions.countDocuments({ kind: "staff" })) > 0, true);
  });

  it("wrong passwords and unknown users get the same answer; lockout after 5 failures", async () => {
    const c = new Client(t.url);
    c.extraHeaders["x-forwarded-for"] = "10.0.0.9";
    const unknown = await c.post("/api/admin/login", { username: "nobody", password: "x" });
    const wrong = await c.post("/api/admin/login", { username: "owner", password: "wrong" });
    assert.equal(unknown.status, 401);
    assert.equal(wrong.status, 401);
    assert.equal(unknown.body.error.message, wrong.body.error.message);
    for (let i = 0; i < 4; i++)
      await c.post("/api/admin/login", { username: "owner", password: "wrong" });
    const locked = await c.post("/api/admin/login", { username: "owner", password: PASSWORD });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, "LOCKED");
    assert.ok(locked.body.error.retryAfterSeconds > 0);
    // Another client IP is not affected: limits are per IP + username behind the proxy.
    const other = new Client(t.url);
    other.extraHeaders["x-forwarded-for"] = "10.0.0.10";
    assert.equal(
      (await other.post("/api/admin/login", { username: "owner", password: PASSWORD })).status,
      200,
    );
  });

  it("requires a session for admin routes (401) and the CSRF header for writes (403)", async () => {
    const anon = new Client(t.url);
    assert.equal((await anon.get("/api/admin/orders")).status, 401);
    assert.equal((await anon.get("/api/admin/me")).body.user, null);
    const c = await loginAs(t, "owner");
    c.csrfHeader = false;
    const noHeader = await c.post("/api/admin/categories", { name: "X" });
    assert.equal(noHeader.status, 403);
    assert.equal(noHeader.body.error.code, "CSRF");
    c.csrfHeader = true;
    c.origin = "https://evil.example";
    assert.equal((await c.post("/api/admin/categories", { name: "X" })).status, 403);
    c.origin = null;
    c.extraHeaders["sec-fetch-site"] = "cross-site";
    assert.equal((await c.post("/api/admin/categories", { name: "X" })).status, 403);
    delete c.extraHeaders["sec-fetch-site"];
    assert.equal((await c.post("/api/admin/categories", { name: "Y" })).status, 201);
  });

  it("logout revokes every session of the user", async () => {
    const a = await loginAs(t, "staff");
    const b = await loginAs(t, "staff");
    assert.equal((await a.post("/api/admin/logout")).status, 200);
    assert.equal((await b.get("/api/admin/orders")).status, 401);
    assert.equal(a.cookies.has("ta_s"), false);
  });

  it("password change keeps this session and revokes the others", async () => {
    const a = await loginAs(t, "manager");
    const b = await loginAs(t, "manager");
    const weak = await a.post("/api/admin/password", {
      currentPassword: PASSWORD,
      newPassword: "short",
    });
    assert.equal(weak.status, 400);
    const wrongCurrent = await a.post("/api/admin/password", {
      currentPassword: "nope",
      newPassword: "a much better passphrase",
    });
    assert.equal(wrongCurrent.status, 400);
    assert.equal(
      (
        await a.post("/api/admin/password", {
          currentPassword: PASSWORD,
          newPassword: "a much better passphrase",
        })
      ).status,
      200,
    );
    assert.equal((await a.get("/api/admin/me")).status, 200);
    assert.equal((await b.get("/api/admin/me")).body.user, null);
    const again = new Client(t.url);
    assert.equal(
      (
        await again.post("/api/admin/login", {
          username: "manager",
          password: "a much better passphrase",
        })
      ).status,
      200,
    );
  });

  it("idle sessions expire", async () => {
    const c = await loginAs(t, "owner");
    const token = c.cookies.get("ta_s")!;
    await t.ctx.col.sessions.updateMany(
      { kind: "staff" },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    assert.equal((await c.get("/api/admin/me")).body.user, null);
    assert.ok(token);
  });
});

describe("roles × routes (table-driven)", () => {
  let t: TestServer;
  let s: Seed;
  const clients = new Map<string, Client>();
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
    for (const role of ROLES) clients.set(role, await loginAs(t, role));
  });
  after(() => t.close());

  it("each role gets 403 exactly when it lacks the route's permission", async () => {
    const routes = (t.app.locals.routes as RouteInfo[]).filter((r) => r.access.kind === "staff");
    assert.ok(routes.length >= 45, `expected many staff routes, got ${routes.length}`);
    for (const route of routes) {
      if (route.access.kind !== "staff") continue;
      assert.ok(PERMISSIONS.includes(route.access.permission));
      // The customer assigned to the salesman, so scoping never masks the permission check.
      const path = route.path.replace(":id", s.customers.corner._id);
      for (const role of ROLES) {
        const c = clients.get(role)!;
        const res = await c.request(route.method, path, route.method === "GET" ? undefined : {});
        const allowed = can(role, route.access.permission);
        if (allowed)
          assert.notEqual(
            res.status,
            403,
            `${role} ${route.method} ${route.path} → ${res.status} ${res.text.slice(0, 120)}`,
          );
        else assert.equal(res.status, 403, `${role} ${route.method} ${route.path} → ${res.status}`);
      }
    }
  });
});
