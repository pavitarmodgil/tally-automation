import { afterEach, describe, expect, it } from "vitest";
import { en, getLanguage, setLanguage, t, tl, type Key } from "../i18n/en.ts";
import { hi } from "../i18n/hi.ts";

afterEach(() => setLanguage("en"));

describe("Hindi strings", () => {
  it("translate every key except tax abbreviations and pass-through text", () => {
    const untranslated = (Object.keys(en) as Key[]).filter((k) => !(k in hi));
    expect(untranslated.sort()).toEqual(["cgst", "cutoff", "igst", "sgst"]);
  });

  it("keep every {placeholder} of the English text", () => {
    for (const [key, text] of Object.entries(hi) as Array<[Key, string]>) {
      const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(names(text), key).toEqual(names(en[key]));
    }
  });

  it("switch at runtime, fall back to English, and translate server labels", () => {
    expect(t("navShop")).toBe("Shop");
    setLanguage("hi");
    expect(getLanguage()).toBe("hi");
    expect(document.documentElement.lang).toBe("hi");
    expect(t("navShop")).toBe("दुकान");
    expect(t("cartItems", { count: 3 })).toBe("3 आइटम");
    expect(t("cgst")).toBe("CGST");
    expect(tl("Waiting for approval")).toBe("मंज़ूरी का इंतज़ार");
    expect(tl("Something new")).toBe("Something new");
    setLanguage("en");
    expect(tl("Waiting for approval")).toBe("Waiting for approval");
  });
});
