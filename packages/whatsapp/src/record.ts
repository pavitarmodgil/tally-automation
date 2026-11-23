/**
 * Turning real Meta webhook payloads into test fixtures (docs/NEXT_PLAN.md P0.4).
 *
 * `classifyMetaPayload` names what a payload contains (text, interactive button/list
 * reply, template button, audio, image, status updates…), so a recorder can keep one of
 * each. `redactMetaPayload` removes personal data while keeping Meta's exact shape:
 * phone numbers are mapped consistently (so `from` still matches `contacts[].wa_id`),
 * names, message text, captions, media and message ids are replaced. Button and list
 * ids/titles are ours and are kept.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

interface MetaMessageLike {
  type?: string;
  interactive?: { type?: string };
}
interface MetaPayloadLike {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: { messages?: MetaMessageLike[]; statuses?: Array<{ status?: string }> };
    }>;
  }>;
}

/** Fixture names for everything in the payload, e.g. ["text"], ["interactive-list_reply"], ["status-read"]. */
export function classifyMetaPayload(body: unknown): string[] {
  const b = body as MetaPayloadLike;
  if (!b || typeof b !== "object" || b.object !== "whatsapp_business_account") return [];
  const out = new Set<string>();
  for (const entry of b.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages" || !change.value) {
        out.add(`field-${change.field ?? "unknown"}`);
        continue;
      }
      for (const m of change.value.messages ?? []) {
        const type = m.type ?? "unknown";
        out.add(type === "interactive" ? `interactive-${m.interactive?.type ?? "unknown"}` : type);
      }
      for (const s of change.value.statuses ?? []) out.add(`status-${s.status ?? "unknown"}`);
    }
  }
  return [...out].map((n) => n.replace(/[^a-z0-9_-]/gi, "_"));
}

/** Keys whose values are phone numbers (WhatsApp ids are the number without "+"). */
const PHONE_KEYS = new Set(["wa_id", "from", "recipient_id", "display_phone_number", "to"]);
/** Keys whose values are free text a person wrote, or file details. */
const TEXT_KEYS = new Set([
  "body",
  "caption",
  "filename",
  "name",
  "formatted_name",
  "first_name",
  "last_name",
  "address",
  "email",
  "url",
  "link",
]);
/** Keys whose values identify a message, media file, conversation or account. */
const ID_KEYS = new Set([
  "id",
  "phone_number_id",
  "sha256",
  "media_id",
  "biz_opaque_callback_data",
]);
/** Parents whose `id`/`title` are our own button/list ids: keep them. */
const KEEP_ID_PARENTS = new Set(["button_reply", "list_reply"]);

export function redactMetaPayload<T = unknown>(body: T): T {
  const phones = new Map<string, string>();
  const ids = new Map<string, string>();
  const fakePhone = (v: string) => {
    const digits = v.replace(/\D/g, "");
    if (!phones.has(digits))
      phones.set(digits, `9190000${String(10_000 + phones.size).padStart(5, "0")}`);
    return phones.get(digits)!;
  };
  const fakeId = (v: string, parent: string | undefined) => {
    if (!ids.has(v)) {
      const n = ids.size + 1;
      ids.set(
        v,
        v.startsWith("wamid.")
          ? `wamid.REDACTED.${n}`
          : parent === "entry"
            ? `000000000000${n}`
            : `redacted-id-${n}`,
      );
    }
    return ids.get(v)!;
  };
  const walk = (value: Json, key: string | undefined, parent: string | undefined): Json => {
    if (Array.isArray(value)) return value.map((v) => walk(v, key, parent));
    if (value && typeof value === "object") {
      const out: Record<string, Json> = {};
      for (const [k, v] of Object.entries(value)) out[k] = walk(v, k, key);
      return out;
    }
    if (typeof value !== "string" || key === undefined) return value;
    if (parent && KEEP_ID_PARENTS.has(parent)) return value;
    if (PHONE_KEYS.has(key))
      return key === "display_phone_number" ? "15550000000" : fakePhone(value);
    if (ID_KEYS.has(key)) return fakeId(value, parent);
    if (TEXT_KEYS.has(key)) return key === "body" ? "redacted text" : "redacted";
    // Anything else that looks like a phone number.
    return value.replace(/\+?\d{10,15}/g, (m) => fakePhone(m));
  };
  return walk(body as Json, undefined, undefined) as T;
}
