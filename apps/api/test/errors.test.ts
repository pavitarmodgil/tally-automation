import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import { z } from "zod";
import {
  AppError,
  badRequest,
  conflict,
  errorHandler,
  forbidden,
  notFound,
  unauthorized,
  unprocessable,
} from "../src/http/errors.ts";
import { json } from "./helpers.ts";

describe("error handler", () => {
  let url = "";
  let close: () => void = () => {};
  before(async () => {
    const app = express();
    app.use(express.json({ limit: "1kb" }));
    app.post("/echo", (req, res) => {
      res.json(req.body);
    });
    app.get("/zod", () => {
      z.object({ a: z.string() }).parse({ a: 1 });
    });
    app.get("/app/:kind", (req) => {
      const map: Record<string, AppError> = {
        bad: badRequest("Bad thing", [{ path: "x", message: "nope" }]),
        unauth: unauthorized(),
        forbid: forbidden(),
        missing: notFound("Order"),
        conflict: conflict("PRICE_CHANGED", "Prices changed", { quote: { total: 1 } }),
        unproc: unprocessable("RULE", "Rule broken"),
        fivehundred: new AppError(503, "TALLY_DOWN", "Tally is down"),
      };
      throw map[String(req.params.kind)];
    });
    app.get("/boom", () => {
      throw new Error("secret internal detail");
    });
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  after(() => close());

  it("maps AppErrors to their status and shape", async () => {
    const cases: Array<[string, number, string]> = [
      ["bad", 400, "BAD_REQUEST"],
      ["unauth", 401, "UNAUTHORIZED"],
      ["forbid", 403, "FORBIDDEN"],
      ["missing", 404, "NOT_FOUND"],
      ["conflict", 409, "PRICE_CHANGED"],
      ["unproc", 422, "RULE"],
      ["fivehundred", 503, "TALLY_DOWN"],
    ];
    for (const [kind, status, code] of cases) {
      const res = await fetch(`${url}/app/${kind}`);
      assert.equal(res.status, status, kind);
      const body = await json(res);
      assert.equal(body.error.code, code);
      if (kind === "bad") assert.deepEqual(body.error.issues, [{ path: "x", message: "nope" }]);
      if (kind === "conflict") assert.deepEqual(body.error.quote, { total: 1 });
      if (kind === "missing") assert.equal(body.error.message, "Order not found.");
    }
  });

  it("returns Zod issues with paths (legacy B5 returned an empty list)", async () => {
    const res = await fetch(`${url}/zod`);
    assert.equal(res.status, 400);
    const body = await json(res);
    assert.equal(body.error.code, "VALIDATION_FAILED");
    assert.equal(body.error.issues[0].path, "a");
  });

  it("hides internal error messages on 500 (legacy B6)", async () => {
    const res = await fetch(`${url}/boom`);
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.doesNotMatch(text, /secret internal detail/);
    assert.match(text, /INTERNAL/);
  });

  it("rejects malformed and oversized JSON", async () => {
    const bad = await fetch(`${url}/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    assert.equal(bad.status, 400);
    assert.equal((await json(bad)).error.code, "BAD_JSON");
    const big = await fetch(`${url}/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ x: "y".repeat(5000) }),
    });
    assert.equal(big.status, 413);
  });
});
