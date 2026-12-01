/**
 * In-memory WhatsApp simulator for dev, demo and all tests.
 *
 * It behaves like the Cloud API where it matters to business logic:
 * - inbound messages are Meta-shaped, signed webhook payloads (so the real webhook path runs);
 * - free-form messages outside the 24-hour customer-service window fail with 131047;
 * - every outbound message gets an id, and delivery statuses can be simulated.
 */
import { randomUUID } from "node:crypto";
import { toWaId } from "@tally/core";
import {
  computeSignature,
  describeGraphError,
  parseMetaWebhook,
  verifyHandshake,
  verifySignature,
} from "./meta.ts";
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

export type SimKind = "text" | "buttons" | "list" | "cta" | "template" | "document";

export interface SimOutbound {
  id: string;
  direction: "out";
  to: string;
  kind: SimKind;
  /** Rendered text a person would read. */
  text: string;
  buttons?: ReplyButton[] | undefined;
  rows?: Array<{ id: string; title: string; description?: string | undefined }> | undefined;
  url?: string | undefined;
  template?: { name: string; language: string; params: string[] } | undefined;
  document?: DocumentRef | undefined;
  status: DeliveryStatus;
  at: Date;
}

export interface SimInbound {
  id: string;
  direction: "in";
  from: string;
  text: string;
  at: Date;
}

export type SimEntry = SimOutbound | SimInbound;

export interface SimulatorOptions {
  appSecret?: string;
  verifyToken?: string;
  now?: () => Date;
  /** Emulate Meta's 24 h rule (default true). */
  enforceWindow?: boolean;
}

export const SIMULATOR_APP_SECRET = "simulator-app-secret";
export const SIMULATOR_VERIFY_TOKEN = "simulator-verify-token";

export class SimulatorProvider implements WhatsAppProvider {
  readonly name = "simulator" as const;
  readonly appSecret: string;
  readonly verifyToken: string;
  readonly log: SimEntry[] = [];
  readonly #lastInbound = new Map<string, Date>();
  readonly #now: () => Date;
  readonly #enforceWindow: boolean;
  #failNext: number | null = null;

  constructor(options: SimulatorOptions = {}) {
    this.appSecret = options.appSecret ?? SIMULATOR_APP_SECRET;
    this.verifyToken = options.verifyToken ?? SIMULATOR_VERIFY_TOKEN;
    this.#now = options.now ?? (() => new Date());
    this.#enforceWindow = options.enforceWindow ?? true;
  }

  verifyWebhook(req: WebhookRequest): VerifyResult {
    if (req.method === "GET") return verifyHandshake(req.query, this.verifyToken);
    return verifySignature(req.rawBody, req.headers["x-hub-signature-256"], this.appSecret)
      ? { ok: true }
      : { ok: false, status: 403, reason: "bad signature" };
  }

  parseInbound(req: WebhookRequest): InboundEvent[] {
    try {
      return parseMetaWebhook(JSON.parse(req.rawBody.toString("utf8")));
    } catch {
      return [];
    }
  }

  /** Build a signed, Meta-shaped webhook request as if a customer sent a message. */
  inbound(
    from: string,
    input:
      | { text: string }
      | { replyId: string; title: string; list?: boolean }
      | { audio: true }
      | { image: true },
    profileName = "Simulator",
  ): WebhookRequest & { messageId: string } {
    const id = `wamid.sim.${randomUUID()}`;
    const at = this.#now();
    let message: Record<string, unknown>;
    let display: string;
    if ("text" in input) {
      message = { type: "text", text: { body: input.text } };
      display = input.text;
    } else if ("replyId" in input) {
      const reply = { id: input.replyId, title: input.title };
      message = {
        type: "interactive",
        interactive: input.list
          ? { type: "list_reply", list_reply: reply }
          : { type: "button_reply", button_reply: reply },
      };
      display = `▸ ${input.title}`;
    } else if ("audio" in input) {
      message = {
        type: "audio",
        audio: {
          id: `media.sim.${randomUUID()}`,
          mime_type: "audio/ogg; codecs=opus",
          voice: true,
        },
      };
      display = "🎤 Voice note";
    } else {
      message = { type: "image", image: { id: `media.sim.${randomUUID()}` } };
      display = "Image";
    }
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "sim-waba",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "910000000000", phone_number_id: "sim-phone" },
                contacts: [{ wa_id: toWaId(from), profile: { name: profileName } }],
                messages: [
                  {
                    from: toWaId(from),
                    id,
                    timestamp: String(Math.floor(at.getTime() / 1000)),
                    ...message,
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    this.#lastInbound.set(from, at);
    this.log.push({ id, direction: "in", from, text: display, at });
    return this.#signed(body, id);
  }

  /** Build a signed status webhook (sent/delivered/read/failed) for an outbound message. */
  status(
    messageId: string,
    status: DeliveryStatus,
    errorCode?: number,
  ): WebhookRequest & { messageId: string } {
    const out = this.log.find((e): e is SimOutbound => e.direction === "out" && e.id === messageId);
    if (out) out.status = status;
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "sim-waba",
          changes: [
            {
              field: "messages",
              value: {
                statuses: [
                  {
                    id: messageId,
                    status,
                    timestamp: String(Math.floor(this.#now().getTime() / 1000)),
                    recipient_id: out ? toWaId(out.to) : "910000000000",
                    ...(errorCode
                      ? { errors: [{ code: errorCode, title: "Simulated failure" }] }
                      : {}),
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    return this.#signed(body, messageId);
  }

  #signed(body: unknown, messageId: string): WebhookRequest & { messageId: string } {
    const rawBody = Buffer.from(JSON.stringify(body));
    return {
      method: "POST",
      query: {},
      headers: {
        "x-hub-signature-256": computeSignature(rawBody, this.appSecret),
        "content-type": "application/json",
      },
      rawBody,
      messageId,
    };
  }

  /** Make the next send fail with a Graph error code (tests). */
  failNext(code: number): void {
    this.#failNext = code;
  }

  /** Messages exchanged with one phone, oldest first. */
  conversation(phone: string): SimEntry[] {
    return this.log.filter((e) => (e.direction === "in" ? e.from === phone : e.to === phone));
  }

  outboundTo(phone: string): SimOutbound[] {
    return this.log.filter((e): e is SimOutbound => e.direction === "out" && e.to === phone);
  }

  /** Phones that have exchanged messages, most recent first. */
  phones(): string[] {
    const seen = new Map<string, number>();
    for (const e of this.log) seen.set(e.direction === "in" ? e.from : e.to, e.at.getTime());
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }

  clear(): void {
    this.log.length = 0;
    this.#lastInbound.clear();
  }

  #send(
    entry: Omit<SimOutbound, "id" | "direction" | "status" | "at">,
    freeForm: boolean,
  ): SendResult {
    if (this.#failNext !== null) {
      const code = this.#failNext;
      this.#failNext = null;
      return {
        ok: false,
        code,
        reason: describeGraphError(code),
        retryable: false,
        reengagementRequired: code === 131047,
      };
    }
    if (freeForm && this.#enforceWindow) {
      const last = this.#lastInbound.get(entry.to);
      if (!last || this.#now().getTime() - last.getTime() > 24 * 3600_000) {
        return {
          ok: false,
          code: 131047,
          reason: describeGraphError(131047),
          retryable: false,
          reengagementRequired: true,
        };
      }
    }
    const id = `wamid.sim.${randomUUID()}`;
    this.log.push({ ...entry, id, direction: "out", status: "sent", at: this.#now() });
    return { ok: true, messageId: id };
  }

  async sendText(to: string, body: string): Promise<SendResult> {
    return this.#send({ to, kind: "text", text: body }, true);
  }

  async sendButtons(
    to: string,
    body: string,
    buttons: readonly ReplyButton[],
  ): Promise<SendResult> {
    validateButtons(buttons);
    return this.#send({ to, kind: "buttons", text: body, buttons: [...buttons] }, true);
  }

  async sendList(
    to: string,
    body: string,
    buttonText: string,
    sections: readonly ListSection[],
  ): Promise<SendResult> {
    validateList(buttonText, sections);
    return this.#send(
      { to, kind: "list", text: body, rows: sections.flatMap((s) => s.rows) },
      true,
    );
  }

  async sendCtaUrl(
    to: string,
    body: string,
    displayText: string,
    url: string,
  ): Promise<SendResult> {
    return this.#send(
      { to, kind: "cta", text: body, url, buttons: [{ id: "cta", title: displayText }] },
      true,
    );
  }

  async sendTemplate(
    to: string,
    name: string,
    language: string,
    params: readonly string[],
  ): Promise<SendResult> {
    const text = `[template ${name}] ${params.join(" · ")}`;
    return this.#send(
      { to, kind: "template", text, template: { name, language, params: [...params] } },
      false,
    );
  }

  async sendDocument(to: string, doc: DocumentRef): Promise<SendResult> {
    return this.#send(
      { to, kind: "document", text: doc.caption ?? doc.filename, document: { ...doc } },
      true,
    );
  }

  async downloadMedia(mediaId: string): Promise<{ data: Buffer; mimeType: string } | null> {
    return mediaId.startsWith("media.sim.")
      ? { data: Buffer.from("simulated-audio"), mimeType: "audio/ogg" }
      : null;
  }
}

/** Provider used when WhatsApp is not configured: nothing is sent; every attempt is recorded as not sent. */
export class DisabledProvider implements WhatsAppProvider {
  readonly name = "disabled" as const;
  verifyWebhook(): VerifyResult {
    return { ok: false, status: 403, reason: "WhatsApp is not configured" };
  }
  parseInbound(): InboundEvent[] {
    return [];
  }
  async #no(): Promise<SendResult> {
    return {
      ok: false,
      reason: "Not sent: WhatsApp is not configured on this server.",
      retryable: false,
    };
  }
  sendText = () => this.#no();
  sendButtons = () => this.#no();
  sendList = () => this.#no();
  sendCtaUrl = () => this.#no();
  sendTemplate = () => this.#no();
  sendDocument = () => this.#no();
  async downloadMedia(): Promise<null> {
    return null;
  }
}
