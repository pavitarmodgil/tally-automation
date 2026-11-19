/**
 * Production / dev entry point: `node apps/api/src/main.ts`.
 * Exits non-zero on bad configuration or when the database is unreachable at boot.
 */
import { ConfigError, loadEnvFile, parseConfig } from "./config.ts";
import { createLogger } from "./logger.ts";
import { startServer } from "./server.ts";

const envFile = loadEnvFile();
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
