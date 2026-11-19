import assert from "node:assert/strict";
import { it } from "node:test";
import { startFakeTally } from "../src/index.ts";

it("accepts an import and answers with a RESPONSE", async () => {
  const tally = await startFakeTally();
  try {
    const res = await fetch(tally.url, { method: "POST", body: "<ENVELOPE/>" });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<CREATED>1<\/CREATED>/);
    assert.equal(tally.requests.length, 1);
  } finally {
    await tally.close();
  }
});
