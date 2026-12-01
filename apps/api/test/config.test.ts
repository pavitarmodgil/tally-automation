import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError, parseConfig } from "../src/config.ts";

const base = {
  PUBLIC_BASE_URL: "http://localhost:5173",
  MONGO_URI: "mongodb://localhost:27017",
  APP_SECRET: "x".repeat(32),
};

describe("config", () => {
  it("applies defaults", () => {
    const c = parseConfig(base);
    assert.equal(c.PORT, 4000);
    assert.equal(c.MONGO_DB_NAME, "tally_automation");
    assert.equal(c.TRUST_PROXY_HOPS, 0);
    assert.equal(c.WHATSAPP_PROVIDER, "disabled");
    assert.equal(c.isProduction, false);
    assert.deepEqual(c.allowedOrigins, ["http://localhost:5173"]);
  });

  it("lists every missing variable at once", () => {
    try {
      parseConfig({});
      assert.fail("expected ConfigError");
    } catch (err) {
      assert.ok(err instanceof ConfigError);
      const joined = err.problems.join("\n");
      assert.match(joined, /PUBLIC_BASE_URL/);
      assert.match(joined, /MONGO_URI/);
      assert.match(joined, /APP_SECRET/);
    }
  });

  it("treats empty strings as unset", () => {
    assert.throws(() => parseConfig({ ...base, APP_SECRET: "  " }), ConfigError);
  });

  it("requires Meta credentials when the provider is meta", () => {
    assert.throws(
      () => parseConfig({ ...base, WHATSAPP_PROVIDER: "meta" }),
      (e: ConfigError) => e.problems.some((p) => p.startsWith("WHATSAPP_APP_SECRET")),
    );
  });

  it("requires Twilio credentials when the provider is twilio", () => {
    assert.throws(
      () => parseConfig({ ...base, WHATSAPP_PROVIDER: "twilio" }),
      (e: ConfigError) => e.problems.some((p) => p.startsWith("TWILIO_AUTH_TOKEN")),
    );
  });

  it("refuses demo mode, the simulator and plain http in production", () => {
    assert.throws(
      () =>
        parseConfig({
          ...base,
          NODE_ENV: "production",
          DEMO_MODE: "true",
          WHATSAPP_PROVIDER: "simulator",
        }),
      (e: ConfigError) =>
        e.problems.some((p) => p.startsWith("DEMO_MODE")) &&
        e.problems.some((p) => p.startsWith("WHATSAPP_PROVIDER")) &&
        e.problems.some((p) => p.startsWith("PUBLIC_BASE_URL")),
    );
  });

  it("accepts a valid production config and normalises allowed origins", () => {
    const c = parseConfig({
      ...base,
      NODE_ENV: "production",
      PUBLIC_BASE_URL: "https://orders.example.com/",
      ALLOWED_ORIGINS: "https://admin.example.com/x, https://orders.example.com",
      TRUST_PROXY_HOPS: "1",
    });
    assert.equal(c.isProduction, true);
    assert.equal(c.TRUST_PROXY_HOPS, 1);
    assert.deepEqual(c.allowedOrigins, ["https://orders.example.com", "https://admin.example.com"]);
  });

  it("rejects a malformed allowed origin", () => {
    assert.throws(() => parseConfig({ ...base, ALLOWED_ORIGINS: "not a url" }), ConfigError);
  });
});
