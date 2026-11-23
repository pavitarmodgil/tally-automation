/**
 * GSTIN validation (format, state code, mod-36 check digit) and the GST state-code table.
 *
 * Structure (15 chars): 2-digit state code · 10-char PAN · entity number (1–9, A–Z) · "Z" · check char.
 * Check char: for i = 0..13, v = index of char in 0-9A-Z; factor alternates 1, 2;
 *   p = v × factor; sum += floor(p / 36) + p mod 36; check = (36 − sum mod 36) mod 36.
 */

const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface GstState {
  code: string;
  name: string;
}

/** GST state / UT codes. 25 (Daman & Diu) merged into 26 in 2020; kept for old GSTINs. */
export const GST_STATES: readonly GstState[] = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "25", name: "Daman and Diu" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "28", name: "Andhra Pradesh (before division)" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
  { code: "99", name: "Centre Jurisdiction" },
];

const STATE_BY_CODE = new Map(GST_STATES.map((s) => [s.code, s]));

export function stateName(code: string): string | undefined {
  return STATE_BY_CODE.get(code)?.name;
}

export function isValidStateCode(code: string): boolean {
  return STATE_BY_CODE.has(code);
}

/** Lower-case letters only, "&" read as "and" (Tally writes "Jammu & Kashmir"). */
function stateKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z]/g, "");
}

/** Older or informal names Tally companies still carry. */
const STATE_ALIASES: Record<string, string> = {
  orissa: "21",
  pondicherry: "34",
  uttaranchal: "05",
  newdelhi: "07",
  nctofdelhi: "07",
  andamanandnicobar: "35",
  dadraandnagarhaveli: "26",
  damananddiu: "26",
};

const STATE_BY_KEY = new Map<string, string>([
  ...GST_STATES.filter((s) => s.code !== "25" && s.code !== "28").map(
    (s) => [stateKey(s.name), s.code] as [string, string],
  ),
  ...Object.entries(STATE_ALIASES),
]);

/**
 * GST state code for a state name as Tally stores it ("Maharashtra", "Jammu & Kashmir",
 * "Orissa"). Case, spacing and "&" do not matter. Unknown names give undefined.
 */
export function stateCodeFromName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  return STATE_BY_KEY.get(stateKey(name));
}

export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARSET.indexOf(first14[i] ?? "");
    if (v < 0) throw new RangeError(`invalid GSTIN character "${first14[i]}"`);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36] as string;
}

export type GstinProblem = "format" | "state" | "checksum";

export interface GstinResult {
  valid: boolean;
  gstin: string;
  problem?: GstinProblem;
  stateCode?: string;
  pan?: string;
}

/** Validate a GSTIN (case and spaces are normalised). */
export function validateGstin(input: string): GstinResult {
  const gstin = input.replace(/\s+/g, "").toUpperCase();
  if (!FORMAT.test(gstin)) return { valid: false, gstin, problem: "format" };
  const stateCode = gstin.slice(0, 2);
  if (!isValidStateCode(stateCode)) return { valid: false, gstin, problem: "state" };
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) {
    return { valid: false, gstin, problem: "checksum" };
  }
  return { valid: true, gstin, stateCode, pan: gstin.slice(2, 12) };
}

export function gstinProblemMessage(problem: GstinProblem): string {
  switch (problem) {
    case "format":
      return "GSTIN must be 15 characters: state code, PAN, entity number, Z, check character.";
    case "state":
      return "The first two digits are not a valid GST state code.";
    case "checksum":
      return "The last character doesn't match (check digit). Please re-check the GSTIN.";
  }
}
