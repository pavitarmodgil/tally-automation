/**
 * Rate limits (V-2.8). One factory for every limiter, so the store is chosen in one place:
 * - RATE_LIMIT_STORE=memory (default): counters live in this process. Right for one instance.
 * - RATE_LIMIT_STORE=mongo: counters live in MongoDB (collection rateLimits, TTL-cleaned), so
 *   several instances behind a load balancer share them. One small write per limited request.
 * If MongoDB is unreachable the request is let through (the database being down already
 * fails anything that matters); the error is logged.
 */
import type { RequestHandler } from "express";
import { rateLimit, type Options, type Store } from "express-rate-limit";
import type { Collection } from "mongodb";
import type { AppContext } from "../context.ts";

export interface RateLimitDoc {
  _id: string;
  hits: number;
  resetTime: Date;
}

/** An express-rate-limit store on one MongoDB collection, shared by every instance. */
export class MongoRateLimitStore implements Store {
  readonly prefix: string;
  readonly localKeys = false;
  readonly #col: Collection<RateLimitDoc>;
  #windowMs = 60_000;

  constructor(col: Collection<RateLimitDoc>, prefix: string) {
    this.#col = col;
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.#windowMs = options.windowMs;
  }

  #id(key: string): string {
    return `${this.prefix}:${key}`;
  }

  async get(key: string) {
    const doc = await this.#col.findOne({ _id: this.#id(key) });
    if (!doc || doc.resetTime <= new Date()) return undefined;
    return { totalHits: doc.hits, resetTime: doc.resetTime };
  }

  /** One atomic update: count a hit, or start a new window when the old one has ended. */
  async increment(key: string) {
    const now = new Date();
    const live = { $gt: ["$resetTime", now] };
    const doc = await this.#col.findOneAndUpdate(
      { _id: this.#id(key) },
      [
        {
          $set: {
            hits: { $cond: [live, { $add: ["$hits", 1] }, 1] },
            resetTime: {
              $cond: [live, "$resetTime", new Date(now.getTime() + this.#windowMs)],
            },
          },
        },
      ],
      { upsert: true, returnDocument: "after" },
    );
    return { totalHits: doc!.hits, resetTime: doc!.resetTime };
  }

  async decrement(key: string): Promise<void> {
    await this.#col.updateOne({ _id: this.#id(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string): Promise<void> {
    await this.#col.deleteOne({ _id: this.#id(key) });
  }
}

export interface LimiterOptions {
  /** Distinct per limiter: counters are kept apart by it. */
  name: string;
  windowMs: number;
  limit: number;
  message: string;
  keyGenerator?: Options["keyGenerator"];
}

/** A rate limiter with the app's 429 shape and the configured store. */
export function limiter(ctx: AppContext, o: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: o.windowMs,
    limit: o.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(o.keyGenerator ? { keyGenerator: o.keyGenerator } : {}),
    ...(ctx.config.RATE_LIMIT_STORE === "mongo"
      ? { store: new MongoRateLimitStore(ctx.col.rateLimits, o.name), passOnStoreError: true }
      : {}),
    handler: (_req, res) => {
      res.status(429).json({ error: { code: "RATE_LIMITED", message: o.message } });
    },
  });
}
