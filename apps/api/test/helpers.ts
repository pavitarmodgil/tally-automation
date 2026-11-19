import { randomUUID } from "node:crypto";
import { parseConfig, type Config } from "../src/config.ts";
import { createLogger } from "../src/logger.ts";
import { startServer, type RunningServer, type StartOptions } from "../src/server.ts";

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

/** Parse a JSON response body for assertions. Tests assert on shape, so `any` is deliberate. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function json(res: Response): Promise<any> {
  return res.json();
}
