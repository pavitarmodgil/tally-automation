/**
 * Deterministic text-order parser (ADR 0010). No network, no randomness.
 *
 * "10 kulfi 5 fries", "kulfi 10, fries 5", "dhai peti kulfi", "sawa sau packet fries"
 *   → { lines: [{ itemId, qty, confidence, sourceText }], unparsed, ambiguous }
 *
 * Numbers: digits; English and transliterated Hindi/Punjabi words; aadha/half 0.5,
 * dedh 1.5, dhai 2.5; sawa N = N + ¼ (sawa sau = 125); paune N = N − ¼ (paune sau = 75);
 * saade N = N + ½; sau/hundred ×100, hazaar ×1000, darjan/dozen ×12.
 * Pack words (peti, carton, box, dabba, packet, pcs…) convert through the item's pack size.
 * Item matching: aliases + normalised names, Damerau-Levenshtein similarity after a light
 * phonetic normalisation; ties go to items this customer ordered before; otherwise ambiguous.
 * Free text is never auto-placed: the customer confirms a pre-filled cart.
 */

export interface ParserItem {
  id: string;
  displayName: string;
  tallyName: string;
  aliases: readonly string[];
  unit: string;
  packSize?: number | undefined;
  packLabel?: string | undefined;
}

export interface ParsedLine {
  itemId: string;
  qty: number;
  confidence: number;
  sourceText: string;
}

export interface AmbiguousLine {
  sourceText: string;
  qty: number;
  candidates: string[];
}

export interface ParseResult {
  lines: ParsedLine[];
  unparsed: string[];
  ambiguous: AmbiguousLine[];
}

export interface ParseOptions {
  /** Item ids this customer has ordered before (tie-breaker). */
  history?: ReadonlySet<string>;
  /** Minimum match score (0–1). Default 0.75. */
  threshold?: number;
}

// prettier-ignore
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  ek: 1, ik: 1, ikk: 1, do: 2, dou: 2, teen: 3, tinn: 3, char: 4, chaar: 4, chār: 4,
  paanch: 5, panch: 5, panj: 5, chhe: 6, chhah: 6, chheh: 6, che: 6, cheh: 6,
  saat: 7, satt: 7, aath: 8, aathh: 8, atth: 8, nau: 9, naun: 9, das: 10, dus: 10,
  gyarah: 11, gyara: 11, barah: 12, bara: 12, baarah: 12, baara: 12, terah: 13, tera: 13,
  chaudah: 14, chauda: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16, satrah: 17,
  atharah: 18, unnees: 19, bees: 20, vih: 20, pachees: 25, pachis: 25, tees: 30,
  chalees: 40, chalis: 40, pachaas: 50, pachas: 50,
};

// prettier-ignore
const FRACTIONS: Record<string, number> = {
  aadha: 0.5, adha: 0.5, aadhi: 0.5, adhi: 0.5, half: 0.5,
  dedh: 1.5, derh: 1.5, dedhh: 1.5,
  dhai: 2.5, dhaai: 2.5, adhai: 2.5, dhayi: 2.5, dhaee: 2.5,
};

// prettier-ignore
const MODIFIERS: Record<string, "quarterUp" | "quarterDown" | "halfUp"> = {
  sawa: "quarterUp", sava: "quarterUp", swa: "quarterUp",
  paune: "quarterDown", pone: "quarterDown", pune: "quarterDown",
  saade: "halfUp", sade: "halfUp", saadhe: "halfUp", sadhe: "halfUp",
};

// prettier-ignore
const MULTIPLIERS: Record<string, number> = {
  sau: 100, hundred: 100, hazaar: 1000, hazar: 1000, thousand: 1000,
  darjan: 12, darzan: 12, dozen: 12, dozens: 12, dz: 12,
};

type PackCanon = "peti" | "carton" | "box" | "packet" | "piece" | "bag" | "tin" | "bottle";

// prettier-ignore
const PACK_WORDS: Record<string, PackCanon> = {
  peti: "peti", pethi: "peti", petti: "peti", petiya: "peti", petiyan: "peti",
  carton: "carton", cartons: "carton", ctn: "carton", ctns: "carton",
  box: "box", boxes: "box", bx: "box", dabba: "box", dabbe: "box", dibba: "box", dibbe: "box",
  packet: "packet", packets: "packet", pkt: "packet", pkts: "packet", pack: "packet",
  packs: "packet", pckt: "packet", pkg: "packet",
  pcs: "piece", pc: "piece", piece: "piece", pieces: "piece", nos: "piece", nag: "piece",
  bag: "bag", bags: "bag", bori: "bag", tin: "tin", tins: "tin",
  bottle: "bottle", bottles: "bottle", btl: "bottle",
};

// prettier-ignore
const STOP_WORDS = new Set([
  "please", "pls", "plz", "kindly", "bhai", "bhaiya", "bhaiyya", "ji", "sir", "madam", "maam",
  "bhejo", "bhej", "bhejna", "bhejdo", "bhijwa", "bhijwado", "bhijwana", "dena", "de", "dedo",
  "chahiye", "chaiye", "chahie", "chaahiye", "chahie", "mujhe", "muje", "hume", "humein",
  "hamein", "hamko", "humko", "order", "send", "need", "want", "required", "req", "of", "ka",
  "ki", "ke", "the", "a", "an", "kar", "karo", "kardo", "to", "hai", "h", "hain", "wala",
  "wali", "wale", "vala", "vali", "vale", "aaj", "kal", "today", "tomorrow", "jaldi", "urgent",
  "asap", "also", "bhi", "x", "qty", "quantity", "more", "extra", "hi", "hello", "hey",
  "namaste", "ok", "okay", "thanks", "thank", "you", "for", "me", "my", "mera", "meri", "humara",
  "add", "item", "items", "aur", "and", "or", "with", "plus",
]);

const SIZE_TOKEN =
  /^\d+(?:\.\d+)?(?:ml|ltr|ltrs|litre|litres|liter|liters|l|kg|kgs|g|gm|gms|gram|grams)$/;

type Token =
  | { type: "num"; value: number; text: string; multiplied?: boolean }
  | { type: "pack"; canon: PackCanon; text: string }
  | { type: "word"; text: string };

/** Lowercase, strip accents and punctuation, split digit/letter runs (keeping sizes like 60ml). */
export function tokenizeText(text: string): string[] {
  let s = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9.\s]/g, " ");
  s = s.replace(/(\d)([a-z])/g, "$1 $2").replace(/([a-z])(\d)/g, "$1 $2");
  s = s.replace(
    /\b(\d+(?:\.\d+)?)\s+(ml|ltr|ltrs|litre|litres|liter|liters|l|kg|kgs|g|gm|gms|gram|grams)\b/g,
    "$1$2",
  );
  return s
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

/** Light phonetic normalisation for Hinglish spellings. */
export function phonetic(word: string): string {
  return word
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    .replace(/ie/g, "i")
    .replace(/y/g, "i")
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/([a-z])\1+/g, "$1");
}

/** Optimal-string-alignment Damerau-Levenshtein distance. */
export function damerauLevenshtein(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= n; i++) {
    const row = d[i] as number[];
    const prev = d[i - 1] as number[];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, ((d[i - 2] as number[])[j - 2] as number) + 1);
      }
      row[j] = v;
    }
  }
  return (d[n] as number[])[m] as number;
}

function tokenSimilarity(p: string, c: string): number {
  if (p === c) return 1;
  const isSize = SIZE_TOKEN.test(p) || SIZE_TOKEN.test(c);
  if (isSize) return p.replace(/\s/g, "") === c.replace(/\s/g, "") ? 1 : 0;
  const a = phonetic(p);
  const b = phonetic(c);
  if (a === b) return 0.97;
  if (a.length >= 3 && b.startsWith(a)) return 0.9;
  if (b.length >= 4 && a.startsWith(b)) return 0.85;
  return 1 - damerauLevenshtein(a, b) / Math.max(a.length, b.length);
}

function nameTokens(name: string): string[] {
  const spaced = name.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return tokenizeText(spaced).filter((t) => !STOP_WORDS.has(t));
}

interface Candidate {
  item: ParserItem;
  names: string[][];
}

function scorePhrase(phrase: string[], cand: Candidate): number {
  let best = 0;
  const joined = phrase.join(" ");
  for (const tokens of cand.names) {
    if (tokens.length === 0) continue;
    if (tokens.join(" ") === joined) return 1.01;
    const matchedScores: number[] = [];
    for (const p of phrase) {
      let m = 0;
      for (const c of tokens) m = Math.max(m, tokenSimilarity(p, c));
      if (m >= 0.6) matchedScores.push(m);
    }
    if (matchedScores.length === 0) continue;
    const avg = matchedScores.reduce((s, v) => s + v, 0) / matchedScores.length;
    const coverage = matchedScores.length / phrase.length;
    let matchedC = 0;
    for (const c of tokens) {
      let m = 0;
      for (const p of phrase) m = Math.max(m, tokenSimilarity(p, c));
      if (m >= 0.8) matchedC++;
    }
    const precision = matchedC / tokens.length;
    const score = avg * (0.7 + 0.3 * coverage) * 0.92 + precision * 0.08;
    best = Math.max(best, score);
  }
  return best;
}

function canonPack(word: string | undefined): PackCanon | null {
  if (!word) return null;
  return PACK_WORDS[word.toLowerCase()] ?? null;
}

function lexTokens(raw: string[]): Token[] {
  const out: Token[] = [];
  const readNumberAt = (i: number): { value: number; consumed: number } | null => {
    const t = raw[i];
    if (t === undefined) return null;
    if (/^\d+(?:\.\d+)?$/.test(t)) return { value: Number(t), consumed: 1 };
    if (t in NUMBER_WORDS) return { value: NUMBER_WORDS[t] as number, consumed: 1 };
    if (t in FRACTIONS) return { value: FRACTIONS[t] as number, consumed: 1 };
    if (t in MULTIPLIERS) return { value: MULTIPLIERS[t] as number, consumed: 1 };
    return null;
  };
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] as string;
    // "bhej do" / "de do" / "kar do": "do" is a verb, not two.
    if (t === "do" && i > 0 && /^(bhej|bhejo|de|kar|bhijwa|send)$/.test(raw[i - 1] ?? "")) continue;
    if (SIZE_TOKEN.test(t)) {
      out.push({ type: "word", text: t });
      continue;
    }
    const mod = MODIFIERS[t];
    if (mod) {
      const next = readNumberAt(i + 1);
      if (next) {
        const nextWord = raw[i + 1] as string;
        const isBigUnit = nextWord in MULTIPLIERS && (MULTIPLIERS[nextWord] as number) >= 100;
        let v = next.value;
        if (mod === "quarterUp") v = isBigUnit ? v * 1.25 : v + 0.25;
        else if (mod === "quarterDown") v = isBigUnit ? v * 0.75 : v - 0.25;
        else v = v + 0.5;
        out.push({ type: "num", value: v, text: `${t} ${nextWord}`, multiplied: isBigUnit });
        i += next.consumed;
      } else if (mod !== "halfUp") {
        out.push({ type: "num", value: mod === "quarterUp" ? 1.25 : 0.75, text: t });
      }
      continue;
    }
    const mult = MULTIPLIERS[t];
    if (mult !== undefined) {
      const prev = out[out.length - 1];
      if (prev && prev.type === "num" && !prev.multiplied) {
        prev.value *= mult;
        prev.text = `${prev.text} ${t}`;
        prev.multiplied = true;
      } else {
        out.push({ type: "num", value: mult, text: t, multiplied: true });
      }
      continue;
    }
    const n = readNumberAt(i);
    if (n) {
      out.push({ type: "num", value: n.value, text: t });
      continue;
    }
    const pack = canonPack(t);
    if (pack) {
      out.push({ type: "pack", canon: pack, text: t });
      continue;
    }
    if (STOP_WORDS.has(t)) continue;
    out.push({ type: "word", text: t });
  }
  return out;
}

interface Group {
  qty: number | null;
  qtyText: string;
  pack: PackCanon | null;
  words: string[];
  source: string[];
}

function groupTokens(tokens: Token[]): Group[] {
  const groups: Group[] = [];
  const fresh = (): Group => ({ qty: null, qtyText: "", pack: null, words: [], source: [] });
  if (tokens.length === 0) return groups;
  const numberFirst = tokens[0]?.type !== "word";
  let g = fresh();
  for (const t of tokens) {
    if (t.type === "num") {
      if (numberFirst) {
        if (g.words.length > 0 || g.qty !== null) {
          groups.push(g);
          g = fresh();
        }
        g.qty = t.value;
        g.qtyText = t.text;
        g.source.push(t.text);
      } else {
        if (g.qty !== null) {
          groups.push(g);
          g = fresh();
        }
        g.qty = t.value;
        g.qtyText = t.text;
        g.source.push(t.text);
      }
    } else if (t.type === "pack") {
      g.pack = t.canon;
      g.source.push(t.text);
    } else {
      if (!numberFirst && g.qty !== null) {
        groups.push(g);
        g = fresh();
      }
      g.words.push(t.text);
      g.source.push(t.text);
    }
  }
  if (g.source.length > 0) groups.push(g);
  return groups;
}

function convertQty(
  value: number,
  pack: PackCanon | null,
  item: ParserItem,
): { qty: number; factor: number } {
  const unitCanon = canonPack(item.unit);
  const labelCanon = canonPack(item.packLabel);
  let qty = value;
  let factor = 1;
  if (pack && pack !== unitCanon) {
    if (pack === "piece") {
      // Pieces asked for, but the item is sold in another unit: can't convert reliably.
      factor *= 0.7;
    } else if (item.packSize && item.packSize > 1) {
      qty = value * item.packSize;
      if (labelCanon !== null && labelCanon !== pack) factor *= 0.9;
    } else {
      factor *= 0.7;
    }
  }
  if (!Number.isInteger(qty)) {
    qty = Math.round(qty);
    factor *= 0.8;
  }
  return { qty, factor };
}

export function parseOrderText(
  text: string,
  items: readonly ParserItem[],
  options: ParseOptions = {},
): ParseResult {
  const threshold = options.threshold ?? 0.75;
  const history = options.history ?? new Set<string>();
  const candidates: Candidate[] = items.map((item) => ({
    item,
    names: [item.displayName, item.tallyName, ...item.aliases].map(nameTokens),
  }));
  const result: ParseResult = { lines: [], unparsed: [], ambiguous: [] };
  const segments = text
    .split(/[\n\r,;|+&]+|\b(?:aur|and)\b/i)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const groups = groupTokens(lexTokens(tokenizeText(segment)));
    for (const g of groups) {
      const sourceText = g.source.join(" ");
      if (g.words.length === 0) {
        if (g.qty !== null || g.pack) result.unparsed.push(sourceText);
        continue;
      }
      const scored = candidates
        .map((c) => ({ c, score: scorePhrase(g.words, c) }))
        .filter((s) => s.score >= threshold)
        .sort((a, b) => b.score - a.score);
      const top = scored[0];
      if (!top) {
        result.unparsed.push(sourceText);
        continue;
      }
      const tied = scored.filter((s) => top.score - s.score < 0.03);
      let chosen = top;
      let confidence = Math.min(1, top.score);
      if (tied.length > 1) {
        const known = tied.filter((s) => history.has(s.c.item.id));
        if (known.length === 1 && known[0]) {
          chosen = known[0];
          confidence *= 0.9;
        } else {
          const baseQty = g.qty ?? 1;
          result.ambiguous.push({
            sourceText,
            qty: baseQty,
            candidates: tied.map((s) => s.c.item.id),
          });
          continue;
        }
      }
      const raw = g.qty ?? 1;
      if (g.qty === null) confidence *= 0.7;
      const { qty, factor } = convertQty(raw, g.pack, chosen.c.item);
      if (qty <= 0) {
        result.unparsed.push(sourceText);
        continue;
      }
      result.lines.push({
        itemId: chosen.c.item.id,
        qty,
        confidence: Math.round(confidence * factor * 100) / 100,
        sourceText,
      });
    }
  }
  return result;
}

/** Heuristic for the WhatsApp bot: does this free text look like an order? */
export function looksLikeOrder(result: ParseResult): boolean {
  return result.lines.length > 0 || result.ambiguous.length > 0;
}
