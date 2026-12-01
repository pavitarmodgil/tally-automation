import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  damerauLevenshtein,
  looksLikeOrder,
  parseOrderText,
  phonetic,
  tokenizeText,
  type ParserItem,
} from "../src/parser.ts";

// Fictional "Demo Frozen Foods" catalog.
const items: ParserItem[] = [
  {
    id: "kulfi-punjabi",
    displayName: "Punjabi Kulfi 60 ml",
    tallyName: "Kulfi_Punjabi_60ml",
    aliases: ["kulfi", "punjabi kulfi"],
    unit: "pcs",
    packSize: 24,
    packLabel: "peti",
  },
  {
    id: "kulfi-malai",
    displayName: "Malai Kulfi 60 ml",
    tallyName: "Kulfi_Malai_60ml",
    aliases: ["malai kulfi"],
    unit: "pcs",
    packSize: 24,
    packLabel: "peti",
  },
  {
    id: "kulfi-mango",
    displayName: "Mango Kulfi 60 ml",
    tallyName: "Kulfi_Mango_60ml",
    aliases: [],
    unit: "pcs",
    packSize: 24,
    packLabel: "peti",
  },
  {
    id: "vanilla-combo",
    displayName: "Vanilla Ice Cream 750 ml Combo",
    tallyName: "Vanilla_750ml_Combo",
    aliases: ["vanilla"],
    unit: "pcs",
  },
  {
    id: "vanilla-tub",
    displayName: "Vanilla Ice Cream 4 L Tub",
    tallyName: "Vanilla_4L_Tub",
    aliases: ["vanilla tub"],
    unit: "pcs",
  },
  {
    id: "fries",
    displayName: "French Fries 2.5 kg",
    tallyName: "FrenchFries_2.5Kg",
    aliases: ["fries", "french fries", "chips"],
    unit: "PKT",
  },
  {
    id: "nuggets",
    displayName: "Chicken Nuggets 1 kg",
    tallyName: "ChickenNuggets_1Kg",
    aliases: ["nuggets"],
    unit: "PKT",
  },
  {
    id: "tikki",
    displayName: "Aloo Tikki 1 kg",
    tallyName: "AlooTikki_1Kg",
    aliases: ["tikki", "aloo tikki"],
    unit: "PKT",
    packSize: 10,
    packLabel: "carton",
  },
  {
    id: "peas",
    displayName: "Green Peas 1 kg",
    tallyName: "GreenPeas_1Kg",
    aliases: ["matar", "peas"],
    unit: "PKT",
  },
  {
    id: "cone",
    displayName: "Chocolate Cone",
    tallyName: "Cone_Chocolate",
    aliases: ["choco cone", "cone"],
    unit: "pcs",
    packSize: 30,
    packLabel: "box",
  },
];

type Expect = Array<[string, number]>;

// [message, expected lines [itemId, qty]]
const table: Array<[string, Expect]> = [
  [
    "10 kulfi 5 fries",
    [
      ["kulfi-punjabi", 10],
      ["fries", 5],
    ],
  ],
  [
    "kulfi 10, fries 5",
    [
      ["kulfi-punjabi", 10],
      ["fries", 5],
    ],
  ],
  ["2 peti kulfi", [["kulfi-punjabi", 48]]],
  ["dhai peti kulfi", [["kulfi-punjabi", 60]]],
  ["dedh peti malai kulfi", [["kulfi-malai", 36]]],
  ["aadha peti kulfi", [["kulfi-punjabi", 12]]],
  ["sawa sau pkt fries", [["fries", 125]]],
  ["paune sau fries", [["fries", 75]]],
  ["paune do peti kulfi", [["kulfi-punjabi", 42]]],
  ["sawa do peti kulfi", [["kulfi-punjabi", 54]]],
  ["saade teen peti kulfi", [["kulfi-punjabi", 84]]],
  ["ek darjan cone", [["cone", 12]]],
  ["2 darjan choco cone", [["cone", 24]]],
  ["do sau fries", [["fries", 200]]],
  [
    "das kulfi aur paanch fries",
    [
      ["kulfi-punjabi", 10],
      ["fries", 5],
    ],
  ],
  ["teen pkt fries", [["fries", 3]]],
  ["char box cone", [["cone", 120]]],
  ["fries x 6", [["fries", 6]]],
  ["6x fries", [["fries", 6]]],
  ["5pkt fries", [["fries", 5]]],
  ["10 kulfee", [["kulfi-punjabi", 10]]],
  ["4 frys", [["fries", 4]]],
  ["3 vanila tub", [["vanilla-tub", 3]]],
  ["vanilla 750ml 2", [["vanilla-combo", 2]]],
  ["2 vanilla 4l", [["vanilla-tub", 2]]],
  ["5 vanilla", [["vanilla-combo", 5]]],
  ["10 matar", [["peas", 10]]],
  [
    "5 nuggets\n3 tikki",
    [
      ["nuggets", 5],
      ["tikki", 3],
    ],
  ],
  ["2 carton tikki", [["tikki", 20]]],
  ["bhai 10 kulfi bhej do", [["kulfi-punjabi", 10]]],
  [
    "please send 4 fries and 2 nuggets",
    [
      ["fries", 4],
      ["nuggets", 2],
    ],
  ],
  ["mujhe 12 mango kulfi chahiye", [["kulfi-mango", 12]]],
  ["Kulfi_Punjabi_60ml 10", [["kulfi-punjabi", 10]]],
  ["10 Kulfi Punjabi 60ml", [["kulfi-punjabi", 10]]],
  [
    "ek peti malai kulfi, do pkt fries; teen tikki",
    [
      ["kulfi-malai", 24],
      ["fries", 2],
      ["tikki", 3],
    ],
  ],
  [
    "5 mango kulfi 5 malai kulfi",
    [
      ["kulfi-mango", 5],
      ["kulfi-malai", 5],
    ],
  ],
  ["chips 3", [["fries", 3]]],
  ["Kulfi 10 Peti", [["kulfi-punjabi", 240]]],
  ["50 chocolate cones", [["cone", 50]]],
  ["2.5 peti kulfi", [["kulfi-punjabi", 60]]],
  ["3 peti cone", [["cone", 90]]],
  ["10 pcs fries", [["fries", 10]]],
  ["kulfi do", [["kulfi-punjabi", 2]]],
  [
    "Namaste ji, 20 nuggets + 10 tikki please",
    [
      ["nuggets", 20],
      ["tikki", 10],
    ],
  ],
  [
    "kulfi: 15 | fries: 7",
    [
      ["kulfi-punjabi", 15],
      ["fries", 7],
    ],
  ],
  ["ik peti kulfi", [["kulfi-punjabi", 24]]],
  ["panj pkt peas", [["peas", 5]]],
  ["aath malai kulfi", [["kulfi-malai", 8]]],
];

describe("parseOrderText — realistic messages", () => {
  assert.ok(table.length >= 40, "at least 40 realistic messages");
  for (const [message, expected] of table) {
    it(JSON.stringify(message), () => {
      const r = parseOrderText(message, items);
      assert.deepEqual(
        r.lines.map((l) => [l.itemId, l.qty]),
        expected,
        `unparsed=${JSON.stringify(r.unparsed)} ambiguous=${JSON.stringify(r.ambiguous)}`,
      );
      for (const l of r.lines) assert.ok(l.confidence > 0 && l.confidence <= 1);
    });
  }
});

describe("parseOrderText — uncertainty", () => {
  it("non-orders produce nothing", () => {
    const r = parseOrderText("hello", items);
    assert.deepEqual(r, { lines: [], unparsed: [], ambiguous: [] });
    assert.equal(looksLikeOrder(r), false);
  });
  it("unknown items and lone numbers go to unparsed", () => {
    assert.deepEqual(parseOrderText("biscuit 10", items).unparsed, ["biscuit 10"]);
    assert.deepEqual(parseOrderText("10", items).unparsed, ["10"]);
  });
  it("ambiguous phrases ask, unless order history breaks the tie", () => {
    const r = parseOrderText("2 ice cream", items);
    assert.equal(r.lines.length, 0);
    assert.deepEqual(r.ambiguous[0]?.candidates.sort(), ["vanilla-combo", "vanilla-tub"]);
    assert.equal(looksLikeOrder(r), true);
    const h = parseOrderText("2 ice cream", items, { history: new Set(["vanilla-tub"]) });
    assert.deepEqual(
      h.lines.map((l) => [l.itemId, l.qty]),
      [["vanilla-tub", 2]],
    );
    assert.ok((h.lines[0]?.confidence ?? 1) < 1);
  });
  it("missing or fractional quantities lower confidence", () => {
    const none = parseOrderText("kulfi", items).lines[0];
    assert.equal(none?.qty, 1);
    assert.ok((none?.confidence ?? 1) <= 0.75);
    const frac = parseOrderText("dhai kulfi", items).lines[0];
    assert.equal(frac?.qty, 3);
    assert.ok((frac?.confidence ?? 1) < 0.9);
    const pcs = parseOrderText("10 pcs fries", items).lines[0];
    assert.ok((pcs?.confidence ?? 1) < 0.8);
  });
  it("pack word without a pack size keeps units with low confidence", () => {
    const l = parseOrderText("2 peti fries", items).lines[0];
    assert.equal(l?.qty, 2);
    assert.ok((l?.confidence ?? 1) < 0.8);
  });
  it("sawa / paune alone and saade without a number", () => {
    assert.equal(parseOrderText("sawa peti kulfi", items).lines[0]?.qty, 30);
    assert.equal(parseOrderText("paune peti kulfi", items).lines[0]?.qty, 18);
    assert.equal(parseOrderText("saade kulfi", items).lines[0]?.qty, 1);
    assert.equal(parseOrderText("darjan cone", items).lines[0]?.qty, 12);
  });
  it("a higher threshold rejects fuzzy matches", () => {
    assert.equal(parseOrderText("4 frys", items, { threshold: 0.99 }).lines.length, 0);
  });
  it("zero quantities are not orders", () => {
    assert.deepEqual(parseOrderText("0 fries", items).unparsed, ["0 fries"]);
  });
});

describe("parser internals", () => {
  it("tokenizes, keeping sizes", () => {
    assert.deepEqual(tokenizeText("10pkt Fries 2.5 Kg, x6."), [
      "10",
      "pkt",
      "fries",
      "2.5kg",
      "x",
      "6",
    ]);
  });
  it("phonetic normalisation", () => {
    assert.equal(phonetic("kulfee"), phonetic("kulfi"));
    assert.equal(phonetic("vanila"), phonetic("vanilla"));
    assert.equal(phonetic("frys"), phonetic("fries"));
  });
  it("Damerau-Levenshtein counts transpositions as one edit", () => {
    assert.equal(damerauLevenshtein("kulfi", "kufli"), 1);
    assert.equal(damerauLevenshtein("", "abc"), 3);
    assert.equal(damerauLevenshtein("abc", ""), 3);
    assert.equal(damerauLevenshtein("kitten", "sitting"), 3);
  });
});
