/**
 * Environment configuration. Deployment wiring (URLs, secrets, transports) lives here;
 * business configuration (ledgers, templates, numbering) lives in the Settings document.
 *
 * The .env file is resolved relative to the repository root, never the working
 * directory (legacy defect H1), and the process fails fast with every missing or
 * invalid variable listed at once.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const csv = z.string().transform((v) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    HOST: z.string().min(1).default("0.0.0.0"),
    PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }),
    ALLOWED_ORIGINS: csv.default([]),
    MONGO_URI: z.string().min(1),
    MONGO_DB_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,63}$/)
      .default("tally_automation"),
    APP_SECRET: z.string().min(32, "APP_SECRET must be at least 32 characters"),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DEMO_MODE: bool.default(false),
    ACCOUNTING_MODE: z.enum(["tally", "none"]).default("tally"),
    TALLY_TRANSPORT: z.enum(["bridge", "direct"]).default("bridge"),
    /** memory: per process (one instance). mongo: shared by every instance (V-2.8). */
    RATE_LIMIT_STORE: z.enum(["memory", "mongo"]).default("memory"),
    TALLY_URL: z.url().default("http://127.0.0.1:9000"),
    WHATSAPP_PROVIDER: z.enum(["meta", "simulator", "twilio", "disabled"]).default("disabled"),
    WHATSAPP_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default("v26.0"),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().optional(),
    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_WHATSAPP_FROM: z.string().optional(),
    WEB_DIST_DIR: z.string().optional(),
    /** Save one redacted fixture per kind of real webhook payload here (docs/WHATSAPP.md). */
    WHATSAPP_RECORD_DIR: z.string().optional(),
    SCHEDULER_INTERVAL_MS: z.coerce.number().int().min(0).default(30_000),
  })
  .superRefine((env, ctx) => {
    if (env.WHATSAPP_PROVIDER === "meta") {
      for (const key of [
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_APP_SECRET",
        "WHATSAPP_VERIFY_TOKEN",
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "required when WHATSAPP_PROVIDER=meta",
          });
        }
      }
    }
    if (env.WHATSAPP_PROVIDER === "twilio") {
      for (const key of [
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_WHATSAPP_FROM",
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "required when WHATSAPP_PROVIDER=twilio",
          });
        }
      }
    }
    if (env.NODE_ENV === "production") {
      if (env.DEMO_MODE) {
        ctx.addIssue({
          code: "custom",
          path: ["DEMO_MODE"],
          message: "demo mode is refused in production",
        });
      }
      if (env.WHATSAPP_PROVIDER === "simulator") {
        ctx.addIssue({
          code: "custom",
          path: ["WHATSAPP_PROVIDER"],
          message: "the simulator is refused in production; use meta, twilio or disabled",
        });
      }
      if (!env.PUBLIC_BASE_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["PUBLIC_BASE_URL"],
          message: "must be https in production",
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export interface Config extends Env {
  isProduction: boolean;
  publicOrigin: string;
  allowedOrigins: string[];
  webDistDir: string;
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

/** Load `.env` from the repo root (or ENV_FILE) into process.env if present. */
export function loadEnvFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = env.ENV_FILE ? path.resolve(env.ENV_FILE) : path.join(REPO_ROOT, ".env");
  if (!existsSync(file)) return undefined;
  process.loadEnvFile(file);
  return file;
}

export function parseConfig(raw: Record<string, string | undefined>): Config {
  // Treat empty strings as unset so `FOO=` in .env behaves like a missing value.
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  const env = result.data;
  const publicOrigin = new URL(env.PUBLIC_BASE_URL).origin;
  const allowedOrigins = [
    publicOrigin,
    ...env.ALLOWED_ORIGINS.map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        throw new ConfigError([`ALLOWED_ORIGINS: "${o}" is not a URL`]);
      }
    }),
  ];
  return {
    ...env,
    isProduction: env.NODE_ENV === "production",
    publicOrigin,
    allowedOrigins: [...new Set(allowedOrigins)],
    webDistDir: env.WEB_DIST_DIR
      ? path.resolve(env.WEB_DIST_DIR)
      : path.join(REPO_ROOT, "apps/web/dist"),
  };
}
