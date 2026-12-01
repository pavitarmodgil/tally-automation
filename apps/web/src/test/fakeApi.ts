import { vi } from "vitest";

export type Handler = (
  body: unknown,
  url: URL,
) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

/** Install a fetch mock routing "METHOD /path" to handlers; returns the call log. */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const queues = new Map<string, Handler[]>();
  for (const [k, v] of Object.entries(routes)) queues.set(k, Array.isArray(v) ? [...v] : [v]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: url.pathname, body });
      const key = `${method} ${url.pathname}`;
      const queue = queues.get(key);
      if (!queue || queue.length === 0)
        return new Response(
          JSON.stringify({ error: { code: "NOT_FOUND", message: `No mock for ${key}` } }),
          { status: 404 },
        );
      const handler = queue.length > 1 ? queue.shift()! : queue[0]!;
      const r = await handler(body, url);
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

export const ME = {
  customer: { id: "c1", displayName: "Sunrise Bakery", creditHold: false, interstate: false },
  business: {
    name: "Demo Frozen Foods",
    initials: "DF",
    whatsappUrl: "https://wa.me/919000000099?text=hi",
    showPrices: true,
    pricingBasis: "exclusive",
    minOrderValuePaise: 0,
    upiEnabled: true,
  },
};

export const CATALOG = {
  showPrices: true,
  basis: "exclusive",
  minOrderValuePaise: 0,
  categories: [{ id: "k", name: "Kulfi" }],
  usualItemIds: ["kulfi"],
  items: [
    {
      id: "kulfi",
      displayName: "Punjabi Kulfi 60 ml",
      categoryId: "k",
      unit: "pcs",
      packSize: 24,
      packLabel: "peti",
      moq: 2,
      step: 2,
      outOfStock: false,
      gstRateBp: 500,
      unitPricePaise: 2500,
      inclusivePaise: 2625,
      exclusivePaise: 2500,
    },
    {
      id: "pista",
      displayName: "Pista Kulfi",
      categoryId: "k",
      unit: "pcs",
      moq: 1,
      step: 1,
      outOfStock: true,
      gstRateBp: 500,
      unitPricePaise: 3000,
      inclusivePaise: 3150,
      exclusivePaise: 3000,
    },
  ],
};

export function quote(unit: number, qty = 4, fingerprint = `fp-${unit}`) {
  const taxable = unit * qty;
  const half = Math.round(taxable * 0.025);
  return {
    ok: true,
    interstate: false,
    basis: "exclusive",
    fingerprint,
    issues: [],
    totals: {
      taxablePaise: taxable,
      cgstPaise: half,
      sgstPaise: half,
      igstPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: taxable + 2 * half,
    },
    lines: [
      {
        itemId: "kulfi",
        displayName: "Punjabi Kulfi 60 ml",
        unit: "pcs",
        qty,
        unitPricePaise: unit,
        gstRateBp: 500,
        taxablePaise: taxable,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: taxable + 2 * half,
      },
    ],
  };
}

export const ORDER = {
  id: "o1",
  number: 1001,
  label: "#1001",
  status: "placed",
  statusLabel: "Waiting for approval",
  canCancel: true,
  createdAt: "2026-03-10T05:30:00.000Z",
  edited: false,
  interstate: false,
  totals: quote(2600).totals,
  lines: [
    {
      itemId: "kulfi",
      displayName: "Punjabi Kulfi 60 ml",
      unit: "pcs",
      qty: 4,
      unitPricePaise: 2600,
      totalPaise: 10920,
    },
  ],
  history: [{ at: "2026-03-10T05:30:00.000Z", title: "Order placed" }],
};
