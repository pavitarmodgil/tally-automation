/** Shapes of the customer API (/api/c/*). */

export interface Me {
  customer: {
    language?: "en" | "hi";
    id: string;
    displayName: string;
    creditHold: boolean;
    interstate: boolean;
  };
  business: {
    name: string;
    initials: string;
    whatsappUrl: string | null;
    showPrices: boolean;
    pricingBasis: "exclusive" | "inclusive";
    minOrderValuePaise: number;
    cutoffNote?: string;
    upiEnabled: boolean;
  };
}

export interface CatalogItem {
  id: string;
  displayName: string;
  categoryId?: string;
  unit: string;
  packSize?: number;
  packLabel?: string;
  unitName?: string;
  moq: number;
  step: number;
  maxQty?: number;
  outOfStock: boolean;
  gstRateBp: number;
  unitPricePaise?: number;
  inclusivePaise?: number;
  exclusivePaise?: number;
}

export interface Catalog {
  showPrices: boolean;
  basis: "exclusive" | "inclusive";
  minOrderValuePaise: number;
  categories: Array<{ id: string; name: string }>;
  usualItemIds: string[];
  items: CatalogItem[];
}

export interface QuoteLine {
  itemId: string;
  displayName: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  gstRateBp: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface Quote {
  ok: boolean;
  interstate: boolean;
  basis: "exclusive" | "inclusive";
  fingerprint: string;
  issues: Array<{ code: string; itemId?: string; message: string; minPaise?: number }>;
  totals: {
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    roundOffPaise: number;
    grandTotalPaise: number;
  };
  lines: QuoteLine[];
}

export interface CustomerOrder {
  id: string;
  number: number;
  label: string;
  status: "placed" | "approved" | "rejected" | "cancelled";
  statusLabel: string;
  canCancel: boolean;
  invoiceNumber?: string;
  invoiceDate?: string;
  dueDate?: string;
  createdAt: string;
  requestedDate?: string;
  customerNote?: string;
  rejectReason?: string;
  edited: boolean;
  interstate: boolean;
  totals: Quote["totals"];
  lines: Array<{
    itemId: string;
    displayName: string;
    unit: string;
    qty: number;
    unitPricePaise: number;
    totalPaise: number;
  }>;
  history: Array<{ at: string; title: string; note?: string }>;
}

export interface Account {
  balancePaise: number;
  overduePaise: number;
  creditDays: number;
  ageing: { notDuePaise: number; d1to30Paise: number; d31to60Paise: number; d60plusPaise: number };
  openInvoices: Array<{
    id: string;
    kind: "opening" | "invoice" | "adjustment";
    number: string;
    date: string;
    dueDate: string;
    amountPaise: number;
    openPaise: number;
    daysPastDue: number;
  }>;
  receipts: Array<{
    id: string;
    number?: string;
    amountPaise: number;
    mode: string;
    date: string;
    reference?: string;
    status: "pending" | "confirmed";
  }>;
  payment: {
    amountPaise: number;
    note: string;
    link: string | null;
    reason?: string;
    qrDataUrl: string | null;
  };
}

export type CartLine = { itemId: string; qty: number };
