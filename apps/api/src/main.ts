/**
 * Production / dev entry point: `node apps/api/src/main.ts`.
 * Exits non-zero on bad configuration or when the database is unreachable at boot.
 */
import { ConfigError, loadEnvFile, parseConfig } from "./config.ts";
import { createLogger } from "./logger.ts";
import { startServer } from "./server.ts";
import { needsOwner, setupCode } from "./services/setup.ts";

const envFile = loadEnvFile();
// `--record <dir>`: keep redacted webhook payloads as test fixtures (docs/WHATSAPP.md).
const recordAt = process.argv.indexOf("--record");
if (recordAt > 0 && process.argv[recordAt + 1])
  process.env.WHATSAPP_RECORD_DIR = process.argv[recordAt + 1];
let config;
try {
  config = parseConfig(process.env);
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    console.error(envFile ? `(loaded ${envFile})` : "(no .env file found; see .env.example)");
    process.exit(1);
  }
  throw err;
}

const logger = createLogger(config.LOG_LEVEL);
try {
  const running = await startServer(config, { logger });
  logger.info({ url: running.url, env: config.NODE_ENV }, "API listening");
  if (await needsOwner(running.ctx)) {
    // Only while there are no users; the code opens nothing once the owner exists.
    logger.warn(
      `First-run setup: open ${config.PUBLIC_BASE_URL}/admin and enter setup code ${setupCode(config.APP_SECRET)} (or run tools/create-user.ts).`,
    );
  }
  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    await running.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
} catch (err) {
  logger.fatal({ err }, "failed to start (is MongoDB reachable?)");
  process.exit(1);
}
