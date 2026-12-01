/**
 * `WHATSAPP_RECORD_DIR` / `--record <dir>`: keep one redacted copy of each kind of real
 * webhook payload (text, button reply, list reply, audio, status…) as a test fixture,
 * so the parser is tested against Meta's real shapes (docs/WHATSAPP.md § Recording).
 * Only verified (signed) requests reach here. An existing fixture is never overwritten.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { classifyMetaPayload, redactMetaPayload } from "@tally/whatsapp";
import type { AppContext } from "../context.ts";

export function recordWebhookFixture(ctx: AppContext, dir: string, rawBody: Buffer): string[] {
  const written: string[] = [];
  try {
    const body: unknown = JSON.parse(rawBody.toString("utf8"));
    const kinds = classifyMetaPayload(body);
    if (kinds.length === 0) return written;
    mkdirSync(dir, { recursive: true });
    const redacted = redactMetaPayload(body);
    for (const kind of kinds) {
      const file = path.join(dir, `${kind}.json`);
      if (existsSync(file)) continue;
      writeFileSync(file, JSON.stringify(redacted, null, 2) + "\n");
      written.push(file);
      ctx.logger.info({ fixture: path.basename(file) }, "recorded a redacted webhook fixture");
    }
  } catch (err) {
    ctx.logger.warn({ err }, "could not record a webhook fixture");
  }
  return written;
}
