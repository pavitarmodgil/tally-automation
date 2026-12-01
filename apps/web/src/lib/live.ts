/**
 * Live updates from the server (server-sent events). One EventSource per URL is shared by
 * every subscriber on the page; the browser reconnects by itself (the server sends
 * `retry: 5000`). Messages are hints that something changed: pages reload what they show.
 */
import { useEffect, useRef } from "react";

export interface LiveMessage {
  type: string;
  orderId?: string;
  receiptId?: string;
  label?: string;
  customerName?: string;
  text?: string;
  state?: string;
}

type Handler = (msg: LiveMessage) => void;

const EVENT_TYPES = [
  "order.placed",
  "order.approved",
  "order.rejected",
  "order.cancelled",
  "order.fulfilment",
  "sync.changed",
  "receipt.pending",
  "receipt.confirmed",
  "registration.created",
] as const;

interface Channel {
  source: EventSource;
  handlers: Set<Handler>;
}
const channels = new Map<string, Channel>();

function channel(url: string): Channel | null {
  if (typeof EventSource === "undefined") return null;
  let ch = channels.get(url);
  if (!ch) {
    const source = new EventSource(url);
    const handlers = new Set<Handler>();
    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (e) => {
        let msg: LiveMessage;
        try {
          msg = JSON.parse((e as MessageEvent<string>).data) as LiveMessage;
        } catch {
          return;
        }
        for (const h of handlers) h(msg);
      });
    }
    ch = { source, handlers };
    channels.set(url, ch);
  }
  return ch;
}

/** Subscribe to a live stream while mounted. The latest handler is always used. */
export function useLive(url: string | null, handler: Handler): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!url) return;
    const ch = channel(url);
    if (!ch) return;
    const h: Handler = (m) => latest.current(m);
    ch.handlers.add(h);
    return () => {
      ch.handlers.delete(h);
      if (ch.handlers.size === 0) {
        ch.source.close();
        channels.delete(url);
      }
    };
  }, [url]);
}

/** Call `reload` (debounced) when a message matches; for "refresh this view" use. */
export function useLiveReload(
  url: string | null,
  matches: (msg: LiveMessage) => boolean,
  reload: () => void,
  delayMs = 250,
): void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLive(url, (msg) => {
    if (!matches(msg)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(reload, delayMs);
  });
}
