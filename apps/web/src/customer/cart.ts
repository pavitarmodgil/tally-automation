/**
 * Cart state: `{ itemId: qty }` kept per customer in localStorage (a per-viewer convenience;
 * the server prices everything). Quotes are fetched debounced; until one arrives, the
 * total is a provisional estimate from server-provided unit prices.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, post, store } from "../lib/api.ts";
import type { CartLine, CatalogItem, Quote } from "./types.ts";

export function cartKey(customerId: string): string {
  return `ta.cart.${customerId}`;
}

export function useCart(customerId: string) {
  const [qty, setQty] = useState<Record<string, number>>(
    () => store.get<Record<string, number>>(cartKey(customerId)) ?? {},
  );
  useEffect(() => {
    store.set(cartKey(customerId), qty);
  }, [customerId, qty]);
  const set = useCallback((itemId: string, n: number) => {
    setQty((q) => {
      const next = { ...q };
      if (n > 0) next[itemId] = n;
      else delete next[itemId];
      return next;
    });
  }, []);
  const replace = useCallback((lines: CartLine[]) => {
    setQty(Object.fromEntries(lines.filter((l) => l.qty > 0).map((l) => [l.itemId, l.qty])));
  }, []);
  // Write through: clearing usually happens right before navigating away (unmount).
  const clear = useCallback(() => {
    store.set(cartKey(customerId), {});
    setQty({});
  }, [customerId]);
  const lines: CartLine[] = Object.entries(qty).map(([itemId, n]) => ({ itemId, qty: n }));
  return { qty, lines, set, replace, clear };
}

/** Instant estimate: inclusive unit prices × qty (marked provisional in the UI). */
export function estimateTotal(lines: CartLine[], items: Map<string, CatalogItem>): number {
  return lines.reduce((s, l) => s + (items.get(l.itemId)?.inclusivePaise ?? 0) * l.qty, 0);
}

export function useQuote(lines: CartLine[], delayMs = 350) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [quotedKey, setQuotedKey] = useState<string | null>(null);
  const key = JSON.stringify(lines);
  const seq = useRef(0);
  useEffect(() => {
    const parsed = JSON.parse(key) as CartLine[];
    if (parsed.length === 0) {
      setQuote(null);
      setLoading(false);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    const timer = setTimeout(() => {
      post<{ quote: Quote }>("/api/c/quote", { lines: parsed })
        .then((r) => {
          if (mine === seq.current) {
            setQuote(r.quote);
            setQuotedKey(key);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (mine === seq.current)
            setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e)));
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false);
        });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [key, delayMs]);
  /** Fresh = the quote was computed for exactly the current cart. */
  const fresh = quote !== null && !loading && quotedKey === key;
  const accept = useCallback(
    (q: Quote) => {
      setQuote(q);
      setQuotedKey(key);
    },
    [key],
  );
  return { quote, accept, loading, error, fresh };
}
