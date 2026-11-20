/**
 * Meta WhatsApp Cloud API client: our own small typed client on `fetch` (ADR 0006).
 *
 * Webhooks: GET verification (hub.mode/hub.verify_token → hub.challenge) and
 * X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(raw body, app secret), compared in
 * constant time. Sending: POST {graph}/{version}/{phone-number-id}/messages.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizePhone, toWaId } from "@tally/core";
import {
  validateButtons,
  validateList,
  type DeliveryStatus,
  type DocumentRef,
  type InboundEvent,
  type ListSection,
  type ReplyButton,
  type SendResult,
  type VerifyResult,
  type WebhookRequest,
  type WhatsAppProvider,
} from "./types.ts";

export interface MetaConfig {
  graphVersion: string;
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  /** Override for tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Request timeout in ms (default 10 s). */
  timeoutMs?: number;
}

export function computeSignature(rawBody: Buffer | string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

/** Constant-time check of X-Hub-Signature-256. */
export function verifySignature(
  rawBody: Buffer,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(computeSignature(rawBody, appSecret));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** GET handshake: echo hub.challenge when the verify token matches. */
export function verifyHandshake(
  query: Readonly<Record<string, string | undefined>>,
  verifyToken: string,
): VerifyResult {
  if (query["hub.mode"] !== "subscribe") {
    return { ok: false, status: 400, reason: "hub.mode must be subscribe" };
  }
  const token = query["hub.verify_token"] ?? "";
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 403, reason: "verify token mismatch" };
  }
  return { ok: true, challenge: query["hub.challenge"] ?? "" };
}

// ── Inbound parsing ──────────────────────────────────────────────────────────

interface MetaWebhookBody {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<
          Record<string, unknown> & {
            id?: string;
            from?: string;
            timestamp?: string;
            type?: string;
          }
        >;
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          recipient_id?: string;
          errors?: Array<{
            code?: number;
            title?: string;
            message?: string;
            error_data?: { details?: string };
          }>;
        }>;
      };
    }>;
  }>;
}

function tsToDate(ts: string | undefined): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

const STATUSES: readonly DeliveryStatus[] = ["sent", "delivered", "read", "failed"];

/** Parse a Meta webhook payload into events. Malformed parts are skipped, never thrown. */
export function parseMetaWebhook(body: unknown): InboundEvent[] {
  const events: InboundEvent[] = [];
  const b = body as MetaWebhookBody;
  if (!b || typeof b !== "object" || b.object !== "whatsapp_business_account") return events;
  for (const entry of b.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages" || !change.value) continue;
      const v = change.value;
      const names = new Map((v.contacts ?? []).map((c) => [c.wa_id ?? "", c.profile?.name]));
      for (const m of v.messages ?? []) {
        const from = normalizePhone(`+${m.from ?? ""}`);
        if (!m.id || !from) continue;
        const base = {
          kind: "message" as const,
          id: m.id,
          from,
          profileName: names.get(m.from ?? ""),
          timestamp: tsToDate(m.timestamp),
        };
        const type = m.type ?? "unknown";
        if (type === "text") {
          const text = (m.text as { body?: string } | undefined)?.body ?? "";
          events.push({ ...base, type: "text", text });
        } else if (type === "interactive") {
          const i = m.interactive as
            | {
                type?: string;
                button_reply?: { id?: string; title?: string };
                list_reply?: { id?: string; title?: string };
              }
            | undefined;
          const reply = i?.button_reply ?? i?.list_reply;
          if (reply?.id)
            events.push({ ...base, type: "reply", replyId: reply.id, title: reply.title ?? "" });
          else
            events.push({ ...base, type: "other", originalType: `interactive:${i?.type ?? "?"}` });
        } else if (type === "button") {
          // Quick-reply button on a template message.
          const btn = m.button as { payload?: string; text?: string } | undefined;
          events.push({
            ...base,
            type: "reply",
            replyId: btn?.payload ?? btn?.text ?? "",
            title: btn?.text ?? "",
          });
        } else if (type === "audio") {
          const a = m.audio as { id?: string; mime_type?: string; voice?: boolean } | undefined;
          if (a?.id) {
            events.push({
              ...base,
              type: "audio",
              mediaId: a.id,
              mimeType: a.mime_type,
              voice: a.voice === true,
            });
          }
        } else {
          events.push({ ...base, type: "other", originalType: type });
        }
      }
      for (const s of v.statuses ?? []) {
        const status = s.status as DeliveryStatus;
        if (!s.id || !STATUSES.includes(status)) continue;
        const err = s.errors?.[0];
        events.push({
          kind: "status",
          messageId: s.id,
          recipient: normalizePhone(`+${s.recipient_id ?? ""}`) ?? s.recipient_id ?? "",
          status,
          timestamp: tsToDate(s.timestamp),
          error: err
            ? {
                code: err.code ?? 0,
                title: err.title ?? "",
                reason: describeGraphError(
                  err.code ?? 0,
                  err.error_data?.details ?? err.message ?? err.title ?? "",
                ),
              }
            : undefined,
        });
      }
    }
  }
  return events;
}

// ── Errors ───────────────────────────────────────────────────────────────────

/** Map Graph / Cloud API error codes to readable "not sent" reasons (Meta error-code docs). */
export function describeGraphError(code: number, fallback = ""): string {
  switch (code) {
    case 131047:
      return "Not sent: more than 24 hours since the customer's last message (needs an approved template).";
    case 131026:
      return "Not sent: message undeliverable (number not on WhatsApp, or the customer hasn't accepted the latest terms).";
    case 131030:
      return "Not sent: recipient is not in the test number's allowed list.";
    case 131021:
      return "Not sent: the recipient is the business number itself.";
    case 131051:
      return "Not sent: unsupported message type.";
    case 131048:
      return "Not sent: spam rate limit hit; too many messages were blocked or reported.";
    case 131056:
      return "Not sent: too many messages to this number in a short time; retrying later.";
    case 130429:
      return "Not sent: throughput limit reached; retrying later.";
    case 131053:
      return "Not sent: the document could not be uploaded or downloaded.";
    case 132000:
      return "Not sent: template parameter count doesn't match the approved template.";
    case 132001:
      return "Not sent: template doesn't exist or isn't approved in this language.";
    case 132015:
    case 132016:
      return "Not sent: template is paused or disabled by Meta (quality).";
    case 131042:
      return "Not sent: payment issue on the WhatsApp Business account.";
    case 131031:
      return "Not sent: the business account is locked.";
    case 368:
      return "Not sent: the business account is temporarily blocked for policy violations.";
    case 190:
      return "Not sent: the access token is invalid or expired (owner must renew the system-user token).";
    case 10:
    case 200:
      return "Not sent: the app lacks permission (check the system-user token's WhatsApp permissions).";
    case 100:
      return `Not sent: invalid request parameter${fallback ? ` (${fallback})` : ""}.`;
    default:
      return `Not sent: WhatsApp error ${code}${fallback ? ` (${fallback})` : ""}.`;
  }
}

const RETRYABLE = new Set([130429, 131056, 131000, 1, 2, 4, 80007]);

// ── Client ───────────────────────────────────────────────────────────────────

export class MetaCloudProvider implements WhatsAppProvider {
  readonly name = "meta" as const;
  readonly #cfg: Required<Omit<MetaConfig, "fetch">> & { fetch: typeof fetch };

  constructor(cfg: MetaConfig) {
    this.#cfg = {
      baseUrl: "https://graph.facebook.com",
      timeoutMs: 10_000,
      ...cfg,
      fetch: cfg.fetch ?? fetch,
    };
  }

  verifyWebhook(req: WebhookRequest): VerifyResult {
    if (req.method === "GET") return verifyHandshake(req.query, this.#cfg.verifyToken);
    const ok = verifySignature(
      req.rawBody,
      req.headers["x-hub-signature-256"],
      this.#cfg.appSecret,
    );
    return ok ? { ok: true } : { ok: false, status: 403, reason: "bad signature" };
  }

  parseInbound(req: WebhookRequest): InboundEvent[] {
    try {
      return parseMetaWebhook(JSON.parse(req.rawBody.toString("utf8")));
    } catch {
      return [];
    }
  }

  async #post(payload: Record<string, unknown>): Promise<SendResult> {
    const url = `${this.#cfg.baseUrl}/${this.#cfg.graphVersion}/${this.#cfg.phoneNumberId}/messages`;
    let res: Response;
    try {
      res = await this.#cfg.fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.#cfg.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          ...payload,
        }),
        signal: AbortSignal.timeout(this.#cfg.timeoutMs),
      });
    } catch (err) {
      return {
        ok: false,
        reason: `Not sent: could not reach WhatsApp (${(err as Error).name}).`,
        retryable: true,
      };
    }
    let body: {
      messages?: Array<{ id?: string }>;
      error?: { code?: number; message?: string; error_data?: { details?: string } };
    };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      body = {};
    }
    const id = body.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, messageId: id };
    const code = body.error?.code ?? res.status;
    return {
      ok: false,
      code,
      reason: describeGraphError(
        code,
        body.error?.error_data?.details ?? body.error?.message ?? "",
      ),
      retryable: RETRYABLE.has(code) || res.status >= 500,
      reengagementRequired: code === 131047,
    };
  }

  sendText(to: string, body: string): Promise<SendResult> {
    return this.#post({ to: toWaId(to), type: "text", text: { body, preview_url: false } });
  }

  async sendButtons(
    to: string,
    body: string,
    buttons: readonly ReplyButton[],
  ): Promise<SendResult> {
    validateButtons(buttons);
    return this.#post({
      to: toWaId(to),
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: {
          buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })),
        },
      },
    });
  }

  async sendList(
    to: string,
    body: string,
    buttonText: string,
    sections: readonly ListSection[],
  ): Promise<SendResult> {
    validateList(buttonText, sections);
    return this.#post({
      to: toWaId(to),
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: body },
        action: {
          button: buttonText,
          sections: sections.map((s) => ({
            ...(s.title ? { title: s.title } : {}),
            rows: s.rows.map((r) => ({
              id: r.id,
              title: r.title,
              ...(r.description ? { description: r.description } : {}),
            })),
          })),
        },
      },
    });
  }

  sendCtaUrl(to: string, body: string, displayText: string, url: string): Promise<SendResult> {
    return this.#post({
      to: toWaId(to),
      type: "interactive",
      interactive: {
        type: "cta_url",
        body: { text: body },
        action: { name: "cta_url", parameters: { display_text: displayText.slice(0, 20), url } },
      },
    });
  }

  sendTemplate(
    to: string,
    name: string,
    language: string,
    params: readonly string[],
  ): Promise<SendResult> {
    return this.#post({
      to: toWaId(to),
      type: "template",
      template: {
        name,
        language: { code: language },
        components: params.length
          ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }]
          : [],
      },
    });
  }

  sendDocument(to: string, doc: DocumentRef): Promise<SendResult> {
    const document: Record<string, string> = { filename: doc.filename };
    if (doc.mediaId) document.id = doc.mediaId;
    else if (doc.link) document.link = doc.link;
    if (doc.caption) document.caption = doc.caption;
    return this.#post({ to: toWaId(to), type: "document", document });
  }

  async downloadMedia(mediaId: string): Promise<{ data: Buffer; mimeType: string } | null> {
    const auth = { Authorization: `Bearer ${this.#cfg.accessToken}` };
    try {
      const meta = await this.#cfg.fetch(
        `${this.#cfg.baseUrl}/${this.#cfg.graphVersion}/${encodeURIComponent(mediaId)}`,
        {
          headers: auth,
          signal: AbortSignal.timeout(this.#cfg.timeoutMs),
        },
      );
      if (!meta.ok) return null;
      const info = (await meta.json()) as { url?: string; mime_type?: string };
      if (!info.url) return null;
      const file = await this.#cfg.fetch(info.url, {
        headers: auth,
        signal: AbortSignal.timeout(this.#cfg.timeoutMs),
      });
      if (!file.ok) return null;
      return {
        data: Buffer.from(await file.arrayBuffer()),
        mimeType: info.mime_type ?? "application/octet-stream",
      };
    } catch {
      return null;
    }
  }
}
