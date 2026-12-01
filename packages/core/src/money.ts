/**
 * Money is integer paise; rates are basis points (5% = 500). No float money anywhere.
 * Rounding is half away from zero, in integer arithmetic.
 */

export type Paise = number;
export type BasisPoints = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertPaise(value: number, label = "amount"): Paise {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a safe integer number of paise, got ${value}`);
  }
  return value;
}

/**
 * Integer division rounding half away from zero. Exact for all safe integers:
 * the float quotient is corrected with the integer remainder.
 */
export function roundDiv(numerator: number, denominator: number): number {
  assertPaise(numerator, "numerator");
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new MoneyError(`denominator must be a positive integer, got ${denominator}`);
  }
  const sign = numerator < 0 ? -1 : 1;
  const a = Math.abs(numerator);
  let q = Math.floor(a / denominator);
  let r = a - q * denominator;
  if (r < 0) {
    q -= 1;
    r += denominator;
  } else if (r >= denominator) {
    q += 1;
    r -= denominator;
  }
  if (r * 2 >= denominator) q += 1;
  return sign * q === 0 ? 0 : sign * q;
}

/** amount × bp / 10000, rounded half away from zero. */
export function applyBp(amount: Paise, bp: BasisPoints): Paise {
  assertPaise(amount);
  assertPaise(bp, "basis points");
  return roundDiv(amount * bp, 10_000);
}

const DECIMAL = /^(-)?(\d+)(?:\.(\d*))?$/;

/**
 * Parse a rupee amount straight to paise without floating-point multiplication.
 * Accepts "1,234.50", "₹ 300.6", "-12", 286.286 (numbers are read through their
 * shortest decimal representation). More than two decimals round half away from zero
 * (legacy data has rates such as 286.286).
 */
export function parseRupees(input: string | number): Paise {
  let s: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new MoneyError(`not a finite amount: ${input}`);
    s = Math.abs(input) < 1e-6 ? "0" : input.toFixed(6);
  } else {
    s = input
      .trim()
      .replace(/^₹\s*/, "")
      .replace(/^rs\.?\s*/i, "")
      .replace(/,/g, "");
  }
  const m = DECIMAL.exec(s);
  if (!m) throw new MoneyError(`not a valid rupee amount: "${input}"`);
  const negative = m[1] === "-";
  const whole = m[2] ?? "0";
  const frac = (m[3] ?? "").padEnd(3, "0");
  let paise = Number(whole) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) paise += 1;
  assertPaise(paise);
  return negative && paise !== 0 ? -paise : paise;
}

/** Exact decimal string for XML/CSV: 30060 → "300.60", -5 → "-0.05". */
export function toDecimalString(paise: Paise): string {
  assertPaise(paise);
  const sign = paise < 0 ? "-" : "";
  const a = Math.abs(paise);
  return `${sign}${Math.trunc(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** Percentage string for basis points: 500 → "5", 250 → "2.5", 1 → "0.01". */
export function bpToPercent(bp: BasisPoints): string {
  assertPaise(bp, "basis points");
  const whole = Math.trunc(bp / 100);
  const frac = String(Math.abs(bp) % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

/** Parse "5", "2.5", "0.25" (percent) → basis points. */
export function percentToBp(input: string | number): BasisPoints {
  return parseRupees(input);
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrWhole = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** ₹1,23,456.70 (Indian grouping). `whole` drops paise when they are zero. */
export function formatINR(paise: Paise, options: { whole?: boolean } = {}): string {
  assertPaise(paise);
  if (options.whole && paise % 100 === 0) return inrWhole.format(paise / 100);
  return inrFormatter.format(paise / 100);
}

export function sumPaise(values: readonly Paise[]): Paise {
  let total = 0;
  for (const v of values) total += assertPaise(v);
  return assertPaise(total, "sum");
}
