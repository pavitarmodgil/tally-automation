import type { ClientSession, Db, MongoClient } from "mongodb";
import type { SimulatorProvider, WhatsAppProvider } from "@tally/whatsapp";
import type { Config } from "./config.ts";
import type { Collections } from "./db/collections.ts";
import type { Logger } from "./logger.ts";
import type { EventBus } from "./services/events.ts";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Everything a request handler or background job needs. Built once per process. */
export interface AppContext {
  config: Config;
  logger: Logger;
  client: MongoClient;
  db: Db;
  col: Collections;
  clock: Clock;
  events: EventBus;
  whatsapp: WhatsAppProvider;
  /** Present when WHATSAPP_PROVIDER=simulator (dev, demo, tests). */
  simulator?: SimulatorProvider | undefined;
  /** Unique per process; used for locks and bridge leases. */
  instanceId: string;
}

/** Run `fn` in a MongoDB transaction (retried on transient errors by the driver). */
export async function withTx<T>(
  ctx: AppContext,
  fn: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = ctx.client.startSession();
  try {
    return await session.withTransaction(fn, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    });
  } finally {
    await session.endSession();
  }
}

/** Atomically increment a named counter. Inside a transaction, an abort rolls it back. */
export async function nextSeq(
  ctx: AppContext,
  key: string,
  session?: ClientSession,
): Promise<number> {
  const doc = await ctx.col.counters.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after", session },
  );
  return doc!.seq;
}
