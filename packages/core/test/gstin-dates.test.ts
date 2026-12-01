import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  daysBetween,
  formatIsoDate,
  fyBounds,
  fyLabel,
  fyShort,
  isIsoDate,
  isWithinIstWindow,
  istDate,
  istMinutesOfDay,
  istStartOfDay,
  parseClock,
  toTallyDate,
} from "../src/dates.ts";
import {
  GST_STATES,
  gstinCheckChar,
  gstinProblemMessage,
  isValidStateCode,
  stateName,
  validateGstin,
  stateCodeFromName,
} from "../src/gstin.ts";

describe("GSTIN", () => {
  // Publicly known, valid GSTINs (check digit verified independently).
  for (const g of ["27AAPFU0939F1ZV", "27AAACR5055K1Z7", "24AAACC1206D1ZM"]) {
    it(`${g} is valid`, () => {
      const r = validateGstin(g);
      assert.equal(r.valid, true);
      assert.equal(r.stateCode, g.slice(0, 2));
      assert.equal(r.pan, g.slice(2, 12));
    });
  }
  const invalid: Array<[string, string]> = [
    ["27AAPFU0939F1ZW", "checksum"],
    ["27AAPFU0939F1Z", "format"],
    ["27AAPFU0939F1AV", "format"],
    ["2XAAPFU0939F1ZV", "format"],
    ["27AAPFU0939F0ZV", "format"],
    ["", "format"],
    ["40AAPFU0939F1ZV", "state"],
    ["00AAPFU0939F1ZV", "state"],
  ];
  for (const [g, problem] of invalid) {
    it(`${JSON.stringify(g)} → ${problem}`, () => {
      const r = validateGstin(g);
      assert.equal(r.valid, false);
      assert.equal(r.problem, problem);
      assert.ok(gstinProblemMessage(r.problem!).length > 10);
    });
  }
  it("normalises case and spaces", () => {
    assert.equal(validateGstin(" 27aapfu0939f1zv ").valid, true);
  });
  it("check char is computed over 14 characters", () => {
    assert.equal(gstinCheckChar("27AAPFU0939F1Z"), "V");
    assert.throws(() => gstinCheckChar("27AAPFU0939F1#"), RangeError);
  });
  it("state table", () => {
    assert.equal(stateName("27"), "Maharashtra");
    assert.equal(stateName("36"), "Telangana");
    assert.equal(stateName("38"), "Ladakh");
    assert.equal(stateName("98"), undefined);
    assert.equal(isValidStateCode("07"), true);
    assert.equal(new Set(GST_STATES.map((s) => s.code)).size, GST_STATES.length);
  });
});

describe("IST and financial-year dates", () => {
  const cases: Array<[string, string, string, string]> = [
    // instant (UTC)              IST date       FY         FY short
    ["2026-03-31T18:00:00Z", "2026-03-31", "2025-26", "25-26"], // 23:30 IST on 31 March
    ["2026-03-31T18:30:00Z", "2026-04-01", "2026-27", "26-27"], // 00:00 IST on 1 April
    ["2026-03-31T19:00:00Z", "2026-04-01", "2026-27", "26-27"], // 00:30 IST, still 31 Mar UTC
    ["2026-01-15T05:00:00Z", "2026-01-15", "2025-26", "25-26"],
    ["2025-04-01T00:00:00Z", "2025-04-01", "2025-26", "25-26"],
    ["2099-12-31T20:00:00Z", "2100-01-01", "2099-00", "99-00"],
  ];
  for (const [instant, date, fy, short] of cases) {
    it(`${instant} → ${date}, FY ${fy}`, () => {
      const at = new Date(instant);
      assert.equal(istDate(at), date);
      assert.equal(fyLabel(date), fy);
      assert.equal(fyShort(date), short);
    });
  }
  it("minutes of day and start of day", () => {
    assert.equal(istMinutesOfDay(new Date("2026-03-31T18:00:00Z")), 23 * 60 + 30);
    assert.equal(istStartOfDay("2026-04-01").toISOString(), "2026-03-31T18:30:00.000Z");
  });
  it("date arithmetic", () => {
    assert.equal(addDays("2024-02-28", 1), "2024-02-29");
    assert.equal(addDays("2025-02-28", 1), "2025-03-01");
    assert.equal(addDays("2026-03-31", 30), "2026-04-30");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
    assert.equal(daysBetween("2026-03-01", "2026-03-31"), 30);
    assert.equal(daysBetween("2026-03-31", "2026-03-01"), -30);
    assert.deepEqual(fyBounds("2026-02-10"), { from: "2025-04-01", to: "2026-03-31" });
  });
  it("validates ISO dates", () => {
    assert.equal(isIsoDate("2026-02-29"), false);
    assert.equal(isIsoDate("2024-02-29"), true);
    assert.equal(isIsoDate("2026-13-01"), false);
    assert.equal(isIsoDate("26-01-01"), false);
    assert.throws(() => addDays("nope", 1), RangeError);
  });
  it("Tally date format", () => {
    assert.equal(toTallyDate("2026-03-31"), "20260331");
  });
  it("IST windows (quiet hours)", () => {
    const at = (iso: string) => new Date(iso);
    assert.equal(isWithinIstWindow(at("2026-05-01T03:30:00Z"), "09:00", "20:00"), true); // 09:00 IST
    assert.equal(isWithinIstWindow(at("2026-05-01T03:29:00Z"), "09:00", "20:00"), false);
    assert.equal(isWithinIstWindow(at("2026-05-01T14:30:00Z"), "09:00", "20:00"), false); // 20:00 IST
    assert.equal(isWithinIstWindow(at("2026-05-01T17:30:00Z"), "22:00", "06:00"), true); // 23:00 IST
    assert.equal(isWithinIstWindow(at("2026-05-01T06:30:00Z"), "22:00", "06:00"), false);
    assert.equal(parseClock("09:30"), 570);
    assert.throws(() => parseClock("24:00"), RangeError);
  });
  it("formats dates for people", () => {
    assert.equal(formatIsoDate("2026-03-31"), "31 Mar 2026");
  });
});

describe("stateCodeFromName", () => {
  it("maps Tally state names to GST codes, ignoring case, spacing and &", () => {
    assert.equal(stateCodeFromName("Maharashtra"), "27");
    assert.equal(stateCodeFromName("  tamil nadu "), "33");
    assert.equal(stateCodeFromName("Jammu & Kashmir"), "01");
    assert.equal(stateCodeFromName("Andhra Pradesh"), "37");
    assert.equal(stateCodeFromName("Dadra & Nagar Haveli and Daman & Diu"), "26");
    assert.equal(stateCodeFromName("Andaman & Nicobar Islands"), "35");
  });
  it("knows older names and rejects unknown ones", () => {
    assert.equal(stateCodeFromName("Orissa"), "21");
    assert.equal(stateCodeFromName("Pondicherry"), "34");
    assert.equal(stateCodeFromName("Uttaranchal"), "05");
    assert.equal(stateCodeFromName("New Delhi"), "07");
    assert.equal(stateCodeFromName("Daman and Diu"), "26");
    assert.equal(stateCodeFromName("Atlantis"), undefined);
    assert.equal(stateCodeFromName(""), undefined);
    assert.equal(stateCodeFromName(undefined), undefined);
  });
});
