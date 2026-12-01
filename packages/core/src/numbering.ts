/**
 * Document numbering. Invoice and receipt numbers come from Settings formats such as
 * `{prefix}/{fy}/{seq:0000}` → `TA/25-26/0007`.
 *
 * GST rule (CGST Rules, r. 46(b)): at most 16 characters, only letters, digits, "-" and "/",
 * unique within the financial year. The format is validated by rendering the widest
 * sequence we promise to support (99,999 per year).
 */
import { fyLabel, fyShort, type IsoDate } from "./dates.ts";

export const MAX_DOC_NUMBER_LENGTH = 16;
export const MAX_SEQ_SUPPORTED = 99_999;
const ALLOWED = /^[A-Za-z0-9/-]+$/;
const TOKEN = /\{(prefix|fy|fyfull|seq)(?::(0+))?\}/g;

export interface NumberFormatInput {
  format: string;
  prefix: string;
}

export function renderDocNumber(input: NumberFormatInput, date: IsoDate, seq: number): string {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new RangeError("sequence must be ≥ 1");
  return input.format.replace(TOKEN, (_m, name: string, pad?: string) => {
    switch (name) {
      case "prefix":
        return input.prefix;
      case "fy":
        return fyShort(date);
      case "fyfull":
        return fyLabel(date);
      default:
        return String(seq).padStart(pad?.length ?? 0, "0");
    }
  });
}

export type FormatProblem =
  "MISSING_SEQ" | "UNKNOWN_TOKEN" | "INVALID_CHARACTERS" | "TOO_LONG" | "MISSING_FY";

export function validateDocNumberFormat(input: NumberFormatInput): FormatProblem | null {
  const stripped = input.format.replace(TOKEN, "");
  if (/[{}]/.test(stripped)) return "UNKNOWN_TOKEN";
  if (!/\{seq(?::0+)?\}/.test(input.format)) return "MISSING_SEQ";
  // Uniqueness is per financial year, so the year must be part of the number.
  if (!/\{fy(full)?\}/.test(input.format)) return "MISSING_FY";
  const sample = renderDocNumber(input, "2099-03-31", MAX_SEQ_SUPPORTED);
  if (!ALLOWED.test(sample)) return "INVALID_CHARACTERS";
  if (sample.length > MAX_DOC_NUMBER_LENGTH) return "TOO_LONG";
  return null;
}

export function formatProblemMessage(problem: FormatProblem): string {
  switch (problem) {
    case "MISSING_SEQ":
      return "The format must contain {seq} (optionally padded, e.g. {seq:0000}).";
    case "UNKNOWN_TOKEN":
      return "Unknown placeholder. Use {prefix}, {fy}, {fyfull} and {seq:0000}.";
    case "INVALID_CHARACTERS":
      return "Only letters, digits, '-' and '/' are allowed (GST invoice-number rule).";
    case "TOO_LONG":
      return `Numbers must be at most ${MAX_DOC_NUMBER_LENGTH} characters, including a 5-digit sequence.`;
    case "MISSING_FY":
      return "Include {fy}: numbers restart every financial year and must stay unique.";
  }
}

/** "#1042" */
export function formatOrderNumber(n: number): string {
  return `#${n}`;
}

/** Counter key for a document series in a financial year: "invoice:2025-26". */
export function seriesKey(kind: "invoice" | "receipt", date: IsoDate): string {
  return `${kind}:${fyLabel(date)}`;
}
