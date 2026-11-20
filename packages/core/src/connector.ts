/**
 * Accounting connector interface. The product owns the front office and connects to
 * the books through this interface (ADR 0005). Implementations live in the API:
 * Tally (through the bridge/outbox) and None (our invoice is the final document).
 */
import type { IsoDate } from "./dates.ts";
import type { Paise } from "./money.ts";

export type VoucherKind = "sales" | "receipt";

export interface ConnectorPostResult {
  /** queued: an outbox job was created; not_applicable: mode none, nothing to post */
  state: "queued" | "not_applicable";
  jobId?: string;
}

export interface ConnectorMasters {
  fetchedAt: Date;
  ledgers: string[];
  stockItems: Array<{ name: string; baseUnits?: string | undefined }>;
  units: string[];
}

export interface OutstandingEntry {
  ledger: string;
  closingBalancePaise: Paise;
}

export interface AccountingConnector {
  readonly mode: "tally" | "none";
  postSales(orderId: string): Promise<ConnectorPostResult>;
  postReceipt(receiptId: string): Promise<ConnectorPostResult>;
  voucherExists(
    kind: VoucherKind,
    number: string,
    date: IsoDate,
  ): Promise<"exists" | "absent" | "unknown">;
  fetchMasters(): Promise<ConnectorMasters | null>;
  fetchOutstanding?(): Promise<OutstandingEntry[] | null>;
}

/** Future: a gateway that confirms payments automatically (ADR 0007). */
export interface PaymentProvider {
  readonly name: string;
  createPaymentRequest(input: {
    amountPaise: Paise;
    reference: string;
    customerPhone: string;
  }): Promise<{ url: string; providerRef: string }>;
}
