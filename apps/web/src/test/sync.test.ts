import { describe, expect, it } from "vitest";
import { olderVersion } from "../admin/pages/Sync.tsx";

describe("bridge version check", () => {
  it("compares numeric parts", () => {
    expect(olderVersion("1.0.0", "1.1.0")).toBe(true);
    expect(olderVersion("1.1.0", "1.1.0")).toBe(false);
    expect(olderVersion("1.10.0", "1.9.0")).toBe(false);
    expect(olderVersion("1.1", "1.1.1")).toBe(true);
    expect(olderVersion("2.0.0", "1.9.9")).toBe(false);
  });
});
