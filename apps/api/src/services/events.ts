/**
 * In-process domain events. Services emit after their writes commit; listeners
 * (WhatsApp notifications, staff alerts) run after the response, and their failures
 * are logged, never surfaced to the user who triggered them.
 */
import type { FulfilmentState } from "@tally/core";
import type { Logger } from "../logger.ts";

export type DomainEvent =
  | { type: "order.placed"; orderId: string }
  | { type: "order.approved"; orderId: string; edited: boolean }
  | { type: "order.rejected"; orderId: string }
  | { type: "order.cancelled"; orderId: string; by: "customer" | "staff" }
  | { type: "order.fulfilment"; orderId: string; state: FulfilmentState }
  | { type: "receipt.pending"; receiptId: string }
  | { type: "receipt.confirmed"; receiptId: string }
  | { type: "registration.created"; registrationId: string }
  | { type: "help.requested"; phone: string; customerId?: string | undefined }
  | { type: "sync.changed"; kind: "sales" | "receipt"; refId: string; state: string };

export type Listener = (event: DomainEvent) => Promise<void>;

export class EventBus {
  readonly #listeners: Listener[] = [];
  readonly #pending = new Set<Promise<void>>();
  readonly #logger: Logger;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  on(listener: Listener): void {
    this.#listeners.push(listener);
  }

  off(listener: Listener): void {
    const i = this.#listeners.indexOf(listener);
    if (i >= 0) this.#listeners.splice(i, 1);
  }

  /** Number of listeners (diagnostics and tests: live streams add and remove one each). */
  get listenerCount(): number {
    return this.#listeners.length;
  }

  emit(event: DomainEvent): void {
    for (const listener of this.#listeners) {
      const p = listener(event)
        .catch((err: unknown) =>
          this.#logger.error({ err, event: event.type }, "event listener failed"),
        )
        .finally(() => this.#pending.delete(p));
      this.#pending.add(p);
    }
  }

  /** Track background work (e.g. webhook processing) so idle() waits for it. */
  track(work: Promise<unknown>): void {
    const p: Promise<void> = work
      .then(() => undefined)
      .catch((err: unknown) => this.#logger.error({ err }, "background work failed"))
      .finally(() => this.#pending.delete(p));
    this.#pending.add(p);
  }

  /** Resolve when every listener started so far has finished (tests, graceful shutdown). */
  async idle(): Promise<void> {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }
}
