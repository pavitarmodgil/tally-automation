/**
 * WhatsApp provider interface. Business logic talks only to this interface; the Meta
 * Cloud API client, the simulator and the optional Twilio adapter implement it.
 */

export interface WebhookRequest {
  method: string;
  query: Readonly<Record<string, string | undefined>>;
  headers: Readonly<Record<string, string | undefined>>;
  /** Exact bytes received (needed for the HMAC signature). */
  rawBody: Buffer;
}

export type VerifyResult =
  { ok: true; challenge?: string } | { ok: false; status: 400 | 403; reason: string };

interface InboundBase {
  /** Provider message id (idempotency key). */
  id: string;
  /** E.164 */
  from: string;
  profileName?: string | undefined;
  timestamp: Date;
}

export type InboundMessage =
  | (InboundBase & { kind: "message"; type: "text"; text: string })
  | (InboundBase & { kind: "message"; type: "reply"; replyId: string; title: string })
  | (InboundBase & {
      kind: "message";
      type: "audio";
      mediaId: string;
      mimeType?: string | undefined;
      voice: boolean;
    })
  | (InboundBase & { kind: "message"; type: "other"; originalType: string });

export type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface InboundStatus {
  kind: "status";
  messageId: string;
  recipient: string;
  status: DeliveryStatus;
  timestamp: Date;
  error?: { code: number; title: string; reason: string } | undefined;
}

export type InboundEvent = InboundMessage | InboundStatus;

export interface ReplyButton {
  id: string;
  /** ≤ 20 characters */
  title: string;
}

export interface ListRow {
  id: string;
  /** ≤ 24 characters */
  title: string;
  /** ≤ 72 characters */
  description?: string | undefined;
}

export interface ListSection {
  title?: string | undefined;
  rows: ListRow[];
}

export interface DocumentRef {
  link?: string | undefined;
  mediaId?: string | undefined;
  filename: string;
  caption?: string | undefined;
}

export type SendResult =
  | { ok: true; messageId: string }
  | {
      ok: false;
      /** Human-readable reason recorded on the notification timeline. */
      reason: string;
      code?: number | string | undefined;
      retryable: boolean;
      /** True when Meta refused because the 24-hour window is closed. */
      reengagementRequired?: boolean | undefined;
    };

export interface WhatsAppProvider {
  readonly name: "meta" | "simulator" | "twilio" | "disabled";
  verifyWebhook(req: WebhookRequest): VerifyResult;
  parseInbound(req: WebhookRequest): InboundEvent[];
  sendText(to: string, body: string): Promise<SendResult>;
  sendButtons(to: string, body: string, buttons: readonly ReplyButton[]): Promise<SendResult>;
  sendList(
    to: string,
    body: string,
    buttonText: string,
    sections: readonly ListSection[],
  ): Promise<SendResult>;
  sendCtaUrl(to: string, body: string, displayText: string, url: string): Promise<SendResult>;
  sendTemplate(
    to: string,
    name: string,
    language: string,
    params: readonly string[],
  ): Promise<SendResult>;
  sendDocument(to: string, doc: DocumentRef): Promise<SendResult>;
  downloadMedia(mediaId: string): Promise<{ data: Buffer; mimeType: string } | null>;
}

export class WhatsAppValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhatsAppValidationError";
  }
}

/** Enforce Meta's interactive-message limits before sending. */
export function validateButtons(buttons: readonly ReplyButton[]): void {
  if (buttons.length < 1 || buttons.length > 3) {
    throw new WhatsAppValidationError("1–3 reply buttons allowed");
  }
  for (const b of buttons) {
    if (b.title.length > 20) throw new WhatsAppValidationError(`button title too long: ${b.title}`);
    if (b.id.length > 256) throw new WhatsAppValidationError("button id too long");
  }
}

export function validateList(buttonText: string, sections: readonly ListSection[]): void {
  const rows = sections.flatMap((s) => s.rows);
  if (rows.length < 1 || rows.length > 10)
    throw new WhatsAppValidationError("1–10 list rows allowed");
  if (buttonText.length > 20) throw new WhatsAppValidationError("list button text too long");
  for (const r of rows) {
    if (r.title.length > 24) throw new WhatsAppValidationError(`row title too long: ${r.title}`);
    if ((r.description ?? "").length > 72)
      throw new WhatsAppValidationError("row description too long");
  }
}
