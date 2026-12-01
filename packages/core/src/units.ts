/**
 * Customer-facing unit names. Tally units are short symbols ("pcs", "PKT", "bx"); people
 * read "piece", "packet", "box". Vouchers keep the Tally symbol; only what customers see
 * changes. An item can override the name (e.g. "cone"), plurals are derived.
 */

const NAMES: Record<string, readonly [string, string]> = {
  pcs: ["piece", "pieces"],
  pc: ["piece", "pieces"],
  nos: ["piece", "pieces"],
  no: ["piece", "pieces"],
  pkt: ["packet", "packets"],
  pkts: ["packet", "packets"],
  packet: ["packet", "packets"],
  bx: ["box", "boxes"],
  box: ["box", "boxes"],
  ctn: ["carton", "cartons"],
  carton: ["carton", "cartons"],
  case: ["case", "cases"],
  bag: ["bag", "bags"],
  tub: ["tub", "tubs"],
  btl: ["bottle", "bottles"],
  bottle: ["bottle", "bottles"],
  can: ["can", "cans"],
  jar: ["jar", "jars"],
  set: ["set", "sets"],
  pair: ["pair", "pairs"],
  doz: ["dozen", "dozen"],
  dozen: ["dozen", "dozen"],
  kg: ["kg", "kg"],
  kgs: ["kg", "kg"],
  g: ["g", "g"],
  gm: ["g", "g"],
  gms: ["g", "g"],
  ltr: ["litre", "litres"],
  l: ["litre", "litres"],
  ml: ["ml", "ml"],
};

/** "cone" → "cones", "box" → "boxes", "peti" → "petis". */
export function pluralize(word: string): string {
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

export interface UnitNames {
  one: string;
  many: string;
}

/** Display names for a Tally unit symbol, or for an item's own override. */
export function unitNames(symbol: string, override?: string | null): UnitNames {
  const own = override?.trim();
  if (own) return { one: own, many: pluralize(own) };
  const known = NAMES[symbol.trim().toLowerCase()];
  return known ? { one: known[0], many: known[1] } : { one: symbol, many: symbol };
}

export function unitName(symbol: string, qty: number, override?: string | null): string {
  const n = unitNames(symbol, override);
  return qty === 1 ? n.one : n.many;
}

/**
 * "48 pieces (2 peti)", "50 pieces (2 peti + 2)", "3 packets". The pack part appears only
 * when the item has a pack size and the quantity is at least one pack.
 */
export function describeQty(
  qty: number,
  unit: string,
  pack?: { size?: number | undefined; label?: string | undefined } | null,
  override?: string | null,
): string {
  const base = `${qty} ${unitName(unit, qty, override)}`;
  const size = pack?.size ?? 0;
  if (size <= 1 || qty < size) return base;
  const packs = Math.floor(qty / size);
  const rest = qty - packs * size;
  const label = pack?.label?.trim() || (packs === 1 ? "pack" : "packs");
  return `${base} (${packs} ${label}${rest ? ` + ${rest}` : ""})`;
}
