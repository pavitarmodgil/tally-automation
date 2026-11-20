import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { json, startTestServer, type TestServer } from "./helpers.ts";

describe("health and readiness", () => {
  let t: TestServer;
  before(async () => {
    t = await startTestServer();
  });
  after(async () => {
    await t.close();
  });

  it("/health is ok without touching the db", async () => {
    const res = await fetch(`${t.url}/health`);
    assert.equal(res.status, 200);
    assert.equal((await json(res)).status, "ok");
    assert.match(res.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/);
  });

  it("/ready is 200 when the db answers", async () => {
    const res = await fetch(`${t.url}/ready`);
    assert.equal(res.status, 200);
  });

  it("unknown API routes return the error shape", async () => {
    const res = await fetch(`${t.url}/api/nope`);
    assert.equal(res.status, 404);
    const body = await json(res);
    assert.equal(body.error.code, "NOT_FOUND");
  });

  it("sets security headers", async () => {
    const res = await fetch(`${t.url}/health`);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /script-src 'self'/);
    assert.equal(res.headers.get("x-powered-by"), null);
  });

  it("compresses text responses when the client accepts gzip", async () => {
    // The print stylesheet is > 1 kB of text, so it is worth compressing.
    const res = await fetch(`${t.url}/api/docs/print.css`, {
      headers: { "accept-encoding": "gzip" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-encoding"), "gzip");
    assert.match(await res.text(), /@page thermal/);
  });

  it("/ready is 503 when the db is down", async () => {
    await t.ctx.client.close(true);
    const res = await fetch(`${t.url}/ready`);
    assert.equal(res.status, 503);
    assert.equal((await json(res)).db, false);
  });
});
