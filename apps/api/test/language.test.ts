import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { issueOrderLink } from "../src/services/links.ts";
import { Client, SYSTEM, seed, startTestServer, type Seed, type TestServer } from "./helpers.ts";

describe("customer language preference", () => {
  let t: TestServer;
  let s: Seed;
  before(async () => {
    t = await startTestServer();
    s = await seed(t.ctx);
  });
  after(() => t.close());

  it("defaults to English, is remembered per customer, and accepts only en/hi", async () => {
    const c = new Client(t.url);
    const link = await issueOrderLink(t.ctx, SYSTEM, s.customers.sunrise);
    await c.post("/api/c/session", { token: link.url.split("/o/")[1] });
    const me = () =>
      c
        .get("/api/c/me")
        .then((r) => (r.body as { customer: { language: string } }).customer.language);
    assert.equal(await me(), "en");
    assert.equal((await c.patch("/api/c/me", { language: "hi" })).status, 200);
    assert.equal(await me(), "hi");
    assert.equal(
      (await t.ctx.col.customers.findOne({ _id: s.customers.sunrise._id }))?.language,
      "hi",
    );
    assert.equal((await c.patch("/api/c/me", { language: "fr" })).status, 400);
    const anon = new Client(t.url);
    assert.equal((await anon.patch("/api/c/me", { language: "hi" })).status, 401);
  });
});
