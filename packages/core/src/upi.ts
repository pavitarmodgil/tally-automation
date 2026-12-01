/**
 * UPI payment links (NPCI deep-link spec):
 *   upi://pay?pa=<VPA>&pn=<payee name>&am=<amount>&cu=INR&tn=<note>
 * Every value is percent-encoded. The amount is an exact decimal string from paise.
 */
import { toDecimalString, type Paise } from "./money.ts";

const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;

export function isValidVpa(vpa: string): boolean {
  return VPA.test(vpa.trim());
}

export interface UpiLinkInput {
  vpa: string;
  payeeName: string;
  amountPaise?: Paise | undefined;
  /** Shown in the payer's app: invoice number or "Balance". Truncated to 50 characters. */
  note: string;
  /** Optional transaction reference (e.g. invoice number) */
  reference?: string | undefined;
}

export function buildUpiLink(input: UpiLinkInput): string {
  const vpa = input.vpa.trim();
  if (!isValidVpa(vpa)) throw new RangeError(`invalid UPI ID: ${vpa}`);
  if (input.amountPaise !== undefined && input.amountPaise <= 0) {
    throw new RangeError("UPI amount must be positive");
  }
  const params: Array<[string, string]> = [
    ["pa", vpa],
    ["pn", input.payeeName.trim().slice(0, 50)],
  ];
  if (input.amountPaise !== undefined) params.push(["am", toDecimalString(input.amountPaise)]);
  params.push(["cu", "INR"]);
  params.push(["tn", input.note.trim().slice(0, 50)]);
  if (input.reference) params.push(["tr", input.reference.slice(0, 35)]);
  return `upi://pay?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}
