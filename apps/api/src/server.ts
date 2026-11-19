import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { systemClock, type AppContext, type Clock } from "./context.ts";
import { connectMongo } from "./db/mongo.ts";
import { createLogger, type Logger } from "./logger.ts";

export interface StartOptions {
  logger?: Logger;
  clock?: Clock;
}

export interface RunningServer {
  ctx: AppContext;
  server: Server;
  url: string;
  close(): Promise<void>;
}

export async function buildContext(
  config: Config,
  options: StartOptions = {},
): Promise<AppContext> {
  const logger = options.logger ?? createLogger(config.LOG_LEVEL);
  const { client, db } = await connectMongo(config.MONGO_URI, config.MONGO_DB_NAME);
  return { config, logger, client, db, clock: options.clock ?? systemClock };
}

export async function startServer(
  config: Config,
  options: StartOptions = {},
): Promise<RunningServer> {
  const ctx = await buildContext(config, options);
  const app = createApp(ctx);
  const server = app.listen(config.PORT, config.HOST);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const host = config.HOST === "0.0.0.0" || config.HOST === "::" ? "localhost" : config.HOST;
  return {
    ctx,
    server,
    url: `http://${host}:${port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.client.close();
    },
  };
}
