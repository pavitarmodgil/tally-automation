/**
 * Business dates are computed in Asia/Kolkata (UTC+05:30, no DST) even when the
 * server runs in UTC. Dates are carried as ISO strings "YYYY-MM-DD".
 * The financial year runs 1 April – 31 March ("2025-26").
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type IsoDate = string;

function istShift(at: Date): Date {
  return new Date(at.getTime() + IST_OFFSET_MS);
}

/** The IST calendar date of an instant. */
export function istDate(at: Date): IsoDate {
  return istShift(at).toISOString().slice(0, 10);
}

/** Minutes since IST midnight (0–1439). */
export function istMinutesOfDay(at: Date): number {
  const d = istShift(at);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** The instant of IST midnight that starts the given date. */
export function istStartOfDay(date: IsoDate): Date {
  const { y, m, d } = parseIsoDate(date);
  return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
}

export function parseIsoDate(date: IsoDate): { y: number; m: number; d: number } {
  const match = ISO_DATE.exec(date);
  if (!match) throw new RangeError(`not an ISO date: ${date}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`not a calendar date: ${date}`);
  }
  return { y, m, d };
}

export function isIsoDate(value: string): boolean {
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const { y, m, d } = parseIsoDate(date);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const a = parseIsoDate(from);
  const b = parseIsoDate(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/** Financial-year start year for a date: April–December → same year; Jan–Mar → previous. */
export function fyStartYear(date: IsoDate): number {
  const { y, m } = parseIsoDate(date);
  return m >= 4 ? y : y - 1;
}

/** "2025-26" */
export function fyLabel(date: IsoDate): string {
  const start = fyStartYear(date);
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "25-26" (used inside invoice numbers, which are limited to 16 characters) */
export function fyShort(date: IsoDate): string {
  const start = fyStartYear(date);
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function fyBounds(date: IsoDate): { from: IsoDate; to: IsoDate } {
  const start = fyStartYear(date);
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** Tally's date format: 20260331 */
export function toTallyDate(date: IsoDate): string {
  parseIsoDate(date);
  return date.replaceAll("-", "");
}

/** "HH:MM" → minutes since midnight. */
export function parseClock(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new RangeError(`not a HH:MM time: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** True when the IST time of `at` is within [start, end). Handles windows across midnight. */
export function isWithinIstWindow(at: Date, start: string, end: string): boolean {
  const now = istMinutesOfDay(at);
  const s = parseClock(start);
  const e = parseClock(end);
  return s <= e ? now >= s && now < e : now >= s || now < e;
}

const displayDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "31 Mar 2026" for an ISO date. */
export function formatIsoDate(date: IsoDate): string {
  return displayDate.format(istStartOfDay(date));
}
