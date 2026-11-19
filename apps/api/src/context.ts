import type { Db, MongoClient } from "mongodb";
import type { Config } from "./config.ts";
import type { Logger } from "./logger.ts";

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
  clock: Clock;
}
