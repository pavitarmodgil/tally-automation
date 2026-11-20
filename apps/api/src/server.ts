import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import {
  DisabledProvider,
  MetaCloudProvider,
  SimulatorProvider,
  type WhatsAppProvider,
} from "@tally/whatsapp";
import { createApp, type AppExtensions } from "./app.ts";
import type { Config } from "./config.ts";
import { systemClock, type AppContext, type Clock } from "./context.ts";
import { collections, ensureIndexes } from "./db/collections.ts";
import { connectMongo } from "./db/mongo.ts";
import { createLogger, type Logger } from "./logger.ts";
import { EventBus } from "./services/events.ts";
import { startBackground } from "./services/scheduler.ts";
import { registerNotifications } from "./services/notifications.ts";
import { ensureSettings } from "./services/settings.ts";

export interface StartOptions {
  logger?: Logger;
  clock?: Clock;
  /** Override the WhatsApp provider (tests). */
  whatsapp?: WhatsAppProvider;
  /** Hook to add routers and background work once the context exists. */
  extend?: (ctx: AppContext) => AppExtensions;
}

export interface RunningServer {
  ctx: AppContext;
  app: Express;
  server: Server;
  url: string;
  close(): Promise<void>;
}

export function createWhatsApp(
  config: Config,
  clock: Clock,
  logger: Logger,
): { provider: WhatsAppProvider; simulator?: SimulatorProvider } {
  switch (config.WHATSAPP_PROVIDER) {
    case "meta":
      return {
        provider: new MetaCloudProvider({
          graphVersion: config.WHATSAPP_GRAPH_VERSION,
          phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID!,
          accessToken: config.WHATSAPP_ACCESS_TOKEN!,
          appSecret: config.WHATSAPP_APP_SECRET!,
          verifyToken: config.WHATSAPP_VERIFY_TOKEN!,
        }),
      };
    case "simulator": {
      const simulator = new SimulatorProvider({ now: () => clock.now() });
      return { provider: simulator, simulator };
    }
    case "twilio":
      logger.warn(
        "Twilio adapter is not part of v1; WhatsApp messages will be recorded as not sent",
      );
      return { provider: new DisabledProvider() };
    default:
      return { provider: new DisabledProvider() };
  }
}

export async function buildContext(
  config: Config,
  options: StartOptions = {},
): Promise<AppContext> {
  const logger = options.logger ?? createLogger(config.LOG_LEVEL);
  const clock = options.clock ?? systemClock;
  const { client, db } = await connectMongo(config.MONGO_URI, config.MONGO_DB_NAME);
  const col = collections(db);
  await ensureIndexes(col);
  const wa = options.whatsapp
    ? {
        provider: options.whatsapp,
        simulator: options.whatsapp instanceof SimulatorProvider ? options.whatsapp : undefined,
      }
    : createWhatsApp(config, clock, logger);
  const ctx: AppContext = {
    config,
    logger,
    client,
    db,
    col,
    clock,
    events: new EventBus(logger),
    whatsapp: wa.provider,
    simulator: wa.simulator,
    instanceId: randomUUID(),
  };
  await ensureSettings(ctx);
  registerNotifications(ctx);
  return ctx;
}

export async function startServer(
  config: Config,
  options: StartOptions = {},
): Promise<RunningServer> {
  const ctx = await buildContext(config, options);
  const app = createApp(ctx, options.extend?.(ctx) ?? {});
  const background = startBackground(ctx);
  const server = app.listen(config.PORT, config.HOST);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const host = config.HOST === "0.0.0.0" || config.HOST === "::" ? "localhost" : config.HOST;
  return {
    ctx,
    app,
    server,
    url: `http://${host}:${port}`,
    async close() {
      await background.stop();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.events.idle();
      await ctx.client.close();
    },
  };
}
