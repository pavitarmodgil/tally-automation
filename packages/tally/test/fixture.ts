import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/**
 * XML snapshot testing. Fixtures are reviewed by hand and double as the samples in
 * docs/tally-samples/. Regenerate deliberately with UPDATE_FIXTURES=1.
 */
export function matchFixture(name: string, actual: string): void {
  const file = path.join(DIR, name);
  if (process.env.UPDATE_FIXTURES === "1" || !existsSync(file)) {
    if (!process.env.UPDATE_FIXTURES && process.env.CI) {
      assert.fail(`missing fixture ${name} (run with UPDATE_FIXTURES=1 locally)`);
    }
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, actual + "\n");
    return;
  }
  assert.equal(actual + "\n", readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
}
