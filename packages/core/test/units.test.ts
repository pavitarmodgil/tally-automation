import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeQty, pluralize, unitName, unitNames } from "../src/index.ts";

describe("customer-facing unit names", () => {
  it("maps Tally symbols, case-insensitively, and falls back to the symbol", () => {
    assert.deepEqual(unitNames("pcs"), { one: "piece", many: "pieces" });
    assert.deepEqual(unitNames("PKT"), { one: "packet", many: "packets" });
    assert.deepEqual(unitNames(" bx "), { one: "box", many: "boxes" });
    assert.deepEqual(unitNames("kg"), { one: "kg", many: "kg" });
    assert.deepEqual(unitNames("Ltr"), { one: "litre", many: "litres" });
    assert.deepEqual(unitNames("XYZ"), { one: "XYZ", many: "XYZ" });
  });

  it("uses an item's own name, with a derived plural", () => {
    assert.deepEqual(unitNames("pcs", "cone"), { one: "cone", many: "cones" });
    assert.deepEqual(unitNames("pcs", "  "), { one: "piece", many: "pieces" });
    assert.deepEqual(unitNames("pcs", null), { one: "piece", many: "pieces" });
    assert.equal(pluralize("box"), "boxes");
    assert.equal(pluralize("pouch"), "pouches");
    assert.equal(pluralize("tray"), "trays");
    assert.equal(pluralize("party"), "parties");
    assert.equal(pluralize("peti"), "petis");
  });

  it("singular for one, plural otherwise", () => {
    assert.equal(unitName("pcs", 1), "piece");
    assert.equal(unitName("pcs", 0), "pieces");
    assert.equal(unitName("pcs", 24), "pieces");
    assert.equal(unitName("pcs", 2, "cone"), "cones");
  });

  it("describes quantities with packs when they apply", () => {
    assert.equal(describeQty(48, "pcs", { size: 24, label: "peti" }), "48 pieces (2 peti)");
    assert.equal(describeQty(50, "pcs", { size: 24, label: "peti" }), "50 pieces (2 peti + 2)");
    assert.equal(describeQty(24, "pcs", { size: 24 }), "24 pieces (1 pack)");
    assert.equal(describeQty(48, "pcs", { size: 24 }), "48 pieces (2 packs)");
    assert.equal(describeQty(10, "pcs", { size: 24, label: "peti" }), "10 pieces");
    assert.equal(describeQty(3, "PKT"), "3 packets");
    assert.equal(describeQty(1, "PKT", null), "1 packet");
    assert.equal(describeQty(5, "pcs", { size: 1, label: "unit" }), "5 pieces");
  });
});
