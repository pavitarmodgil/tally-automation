/**
 * Phone numbers are stored and compared in E.164 (`+919000000001`).
 * Indian numbers are the default: a bare 10-digit mobile gets +91.
 */

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Normalise user or provider input to E.164. Returns null when the input
 * cannot be a valid phone number.
 *
 * Accepts: "+91 90000 00001", "09000000001", "9000000001", "919000000001",
 * "whatsapp:+919000000001", "0091 9000000001", "(+1) 415-555-0100".
 */
export function normalizePhone(input: string, defaultCountryCode = "91"): string | null {
  let s = input.trim().toLowerCase();
  if (s.startsWith("whatsapp:")) s = s.slice("whatsapp:".length);
  s = s.replace(/[\s\-().]/g, "");
  if (s.length === 0) return null;
  let digits: string;
  if (s.startsWith("+")) {
    digits = s.slice(1);
  } else if (s.startsWith("00")) {
    digits = s.slice(2);
  } else if (/^0\d{10}$/.test(s)) {
    digits = defaultCountryCode + s.slice(1);
  } else if (/^\d{10}$/.test(s)) {
    digits = defaultCountryCode + s;
  } else {
    digits = s;
  }
  if (!/^\d+$/.test(digits)) return null;
  const e164 = `+${digits}`;
  if (!E164.test(e164)) return null;
  if (digits.startsWith("91") && digits.length !== 12) return null;
  return e164;
}

export function isE164(value: string): boolean {
  return E164.test(value);
}

/** WhatsApp ids are E.164 without the plus. */
export function toWaId(e164: string): string {
  return e164.replace(/^\+/, "");
}

/** National significant number for display: +919000000001 → 90000 00001. */
export function formatPhone(e164: string): string {
  if (e164.startsWith("+91") && e164.length === 13) {
    const n = e164.slice(3);
    return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
  }
  return e164;
}

/**
 * Mask a phone for logs: +919876543210 → 98XXXXX210. Works on any string that
 * contains at least 6 digits; anything shorter is fully masked.
 */
export function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 6) return "X".repeat(Math.max(digits.length, 3));
  const national = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  return national.slice(0, 2) + "X".repeat(national.length - 5) + national.slice(-3);
}

/** Replace every phone-like run of digits inside free text with its masked form. */
export function maskPhonesInText(text: string): string {
  return text.replace(/\+?\d[\d\s-]{8,16}\d/g, (m) => maskPhone(m));
}
