import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TEMPLATE_BODIES, TEMPLATE_PARAMS, renderTemplateBody } from "../src/services/messages.ts";
import { updateSettings } from "../src/services/settings.ts";
import { TEMPLATE_KEYS } from "../src/settings.ts";
import { SYSTEM, loginAs, seed, startTestServer, type TestServer } from "./helpers.ts";

describe("WhatsApp template bodies", () => {
  it("each body uses exactly {{1}}..{{n}} for its n parameters", () => {
    for (const key of TEMPLATE_KEYS) {
      const used = [...TEMPLATE_BODIES[key].matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      const n = TEMPLATE_PARAMS[key].length;
      assert.deepEqual(
        [...new Set(used)].sort((a, b) => a - b),
        Array.from({ length: n }, (_, i) => i + 1),
        key,
      );
    }
    assert.equal(
      renderTemplateBody("payment_received", ["₹500.00", "RC/26-27/0001", "₹0.00"]),
      "We received ₹500.00 (receipt RC/26-27/0001). Thank you! Balance: ₹0.00.",
    );
    assert.equal(renderTemplateBody("staff_alert", []), "", "missing parameters render empty");
  });
});

describe("simulator shows templates as the customer would see them", () => {
  let t: TestServer;
  before(async () => {
    t = await startTestServer();
    await seed(t.ctx);
  });
  after(() => t.close());

  it("renders the approved body, also for a template configured under another name", async () => {
    await updateSettings(t.ctx, SYSTEM, {
      whatsapp: { templates: { order_received: { name: "ord_rcv_v2", language: "en" } } },
    });
    const phone = "+919000000055";
    await t.ctx.simulator!.sendTemplate(phone, "ord_rcv_v2", "en", ["Ramesh", "#1001", "₹100.00"]);
    await t.ctx.simulator!.sendTemplate(phone, "unknown_template", "en", ["x"]);
    const staff = await loginAs(t, "owner");
    const r = await staff.get(`/api/admin/simulator?phone=${encodeURIComponent(phone)}`);
    assert.equal(r.status, 200);
    const texts = (r.body as { conversation: Array<{ text: string }> }).conversation.map(
      (e) => e.text,
    );
    assert.deepEqual(texts, [
      "Thanks Ramesh! We got your order #1001 (₹100.00). We'll message you when it's approved.",
      "[template unknown_template] x",
    ]);
  });
});
