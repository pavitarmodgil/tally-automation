/**
 * Structured logging with pino. PII is masked (phones), secrets and tokens are
 * redacted, and raw webhook bodies / full XML are never logged at info level.
 */
import { pino, type Logger } from "pino";
import { maskPhonesInText } from "@tally/core";

export type { Logger };

const REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-bridge-key"]',
  'req.headers["x-hub-signature-256"]',
  'res.headers["set-cookie"]',
  "password",
  "*.password",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
];

/** Long opaque path segments (link tokens, document tokens) are replaced in logged URLs. */
export function scrubUrl(url: string): string {
  const [pathPart = "", query] = url.split("?", 2);
  const scrubbed = pathPart.replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$|\.)/g, "/***");
  return maskPhonesInText(query ? `${scrubbed}?***` : scrubbed);
}

export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: undefined,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    destination,
  );
}
