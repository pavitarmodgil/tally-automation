import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatPhone,
  isE164,
  maskPhone,
  maskPhonesInText,
  normalizePhone,
  toWaId,
} from "../src/phone.ts";

describe("normalizePhone", () => {
  const cases: Array<[string, string | null]> = [
    ["9000000001", "+919000000001"],
    ["09000000001", "+919000000001"],
    ["+91 90000 00001", "+919000000001"],
    ["919000000001", "+919000000001"],
    ["whatsapp:+919000000001", "+919000000001"],
    ["0091 9000000001", "+919000000001"],
    ["(+1) 415-555-0100", "+14155550100"],
    ["+44 20 7946 0958", "+442079460958"],
    ["91900000000", null],
    ["+9190000000011", null],
    ["", null],
    ["   ", null],
    ["abc", null],
    ["+0123456789", null],
    ["12345", null],
  ];
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} → ${expected}`, () => {
      assert.equal(normalizePhone(input), expected);
    });
  }
  it("honours a different default country", () => {
    assert.equal(normalizePhone("4155550100", "1"), "+14155550100");
  });
});

describe("phone helpers", () => {
  it("isE164", () => {
    assert.equal(isE164("+919000000001"), true);
    assert.equal(isE164("919000000001"), false);
  });
  it("toWaId strips the plus", () => {
    assert.equal(toWaId("+919000000001"), "919000000001");
  });
  it("formatPhone groups Indian numbers", () => {
    assert.equal(formatPhone("+919000000001"), "+91 90000 00001");
    assert.equal(formatPhone("+14155550100"), "+14155550100");
  });
  it("maskPhone keeps 2 leading and 3 trailing digits of the national number", () => {
    assert.equal(maskPhone("+919876543210"), "98XXXXX210");
    assert.equal(maskPhone("9876543210"), "98XXXXX210");
    assert.equal(maskPhone("+14155550100"), "14XXXXXX100");
    assert.equal(maskPhone("123"), "XXX");
  });
  it("maskPhonesInText masks phones inside messages", () => {
    assert.equal(maskPhonesInText("from +91 98765 43210 ok"), "from 98XXXXX210 ok");
    assert.equal(maskPhonesInText("/api/x/919876543210"), "/api/x/98XXXXX210");
  });
});
