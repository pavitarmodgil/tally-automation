/** Settings without code (§11): business, invoicing, collections, accounting, WhatsApp. */
import { useState, type ReactNode } from "react";
import { parseRupees, toDecimalString, GST_STATES } from "@tally/core";
import { Button, Field, useToast } from "../../components/ui.tsx";
import { patch, post } from "../../lib/api.ts";
import { Link } from "../../lib/router.tsx";
import { Loaded, PageHeader, errorText, useAdmin, useLoad } from "../lib.tsx";

type Json = Record<string, unknown>;
interface SettingsResponse {
  settings: {
    business: Json;
    invoicing: Json;
    orders: Json;
    collections: Json & { reminders: Json };
    accounting: Json & { ledgers: Json };
    alerts: Json;
    whatsapp: Json & {
      templates: Record<string, { name: string; language: string }>;
      staffAlertNumbers: string[];
    };
  };
  deployment: {
    tallyTransport: string;
    whatsappProvider: string;
    graphVersion: string;
    publicBaseUrl: string;
    demo: boolean;
  };
}

const LEDGER_KEYS = [
  "sales",
  "cgst",
  "sgst",
  "igst",
  "roundOff",
  "cash",
  "upi",
  "cheque",
  "bankTransfer",
] as const;
const TEMPLATE_KEYS = [
  "order_received",
  "order_approved",
  "order_changed",
  "order_rejected",
  "invoice_ready",
  "payment_reminder",
  "payment_received",
  "staff_alert",
];

function Section({
  title,
  children,
  onSave,
  editable,
}: {
  title: string;
  children: ReactNode;
  onSave: () => Promise<void>;
  editable: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void onSave().finally(() => setBusy(false));
      }}
    >
      <h2>{title}</h2>
      <fieldset disabled={!editable} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        {children}
      </fieldset>
      {editable ? (
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            Save {title.toLowerCase()}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export function SettingsPage() {
  const { can } = useAdmin();
  const state = useLoad<SettingsResponse>("/api/admin/settings");
  return (
    <>
      <PageHeader title="Settings">
        {can("settings.manage") ? (
          <Link className="btn" to="/admin/setup">
            Setup checklist
          </Link>
        ) : null}
        {can("data.export") ? (
          <a className="btn" href="/api/admin/export/all.zip" download>
            Export all data (.zip)
          </a>
        ) : null}
      </PageHeader>
      <Loaded state={state}>{(d) => <SettingsForms data={d} reload={state.reload} />}</Loaded>
    </>
  );
}

function SettingsForms({ data, reload }: { data: SettingsResponse; reload: () => void }) {
  const { can } = useAdmin();
  const toast = useToast();
  const editable = can("settings.manage");
  const s = data.settings;
  const [b, setB] = useState({
    name: String(s.business.name ?? ""),
    initials: String(s.business.initials ?? ""),
    whatsappNumber: String(s.business.whatsappNumber ?? ""),
    phone: String(s.business.phone ?? ""),
    address: String(s.business.address ?? ""),
    gstin: String(s.business.gstin ?? ""),
    stateCode: String(s.business.stateCode ?? ""),
    showPrices: Boolean(s.business.showPrices),
    pricingBasis: String(s.business.pricingBasis ?? "exclusive"),
    minOrder: toDecimalString(Number(s.business.minOrderValuePaise ?? 0)),
    cutoffNote: String(s.business.cutoffNote ?? ""),
  });
  const [inv, setInv] = useState({ ...(s.invoicing as Record<string, string | boolean>) });
  const [col, setCol] = useState({
    upiVpa: String(s.collections.upiVpa ?? ""),
    upiPayeeName: String(s.collections.upiPayeeName ?? ""),
    defaultCreditDays: String(s.collections.defaultCreditDays ?? 15),
    creditHoldOverdueDays: String(s.collections.creditHoldOverdueDays ?? 45),
    remindersEnabled: Boolean(s.collections.reminders.enabled),
    minDaysBetween: String(s.collections.reminders.minDaysBetween ?? 7),
    quietStart: String(s.collections.reminders.quietStart ?? "09:00"),
    quietEnd: String(s.collections.reminders.quietEnd ?? "20:00"),
  });
  const [acc, setAcc] = useState({
    mode: String(s.accounting.mode),
    company: String(s.accounting.company),
    salesVoucherType: String(s.accounting.salesVoucherType),
    receiptVoucherType: String(s.accounting.receiptVoucherType),
    billWise: Boolean(s.accounting.billWise),
    dateMode: String(s.accounting.dateMode),
    fixedDate: String(s.accounting.fixedDate ?? ""),
    signConvention: String(s.accounting.signConvention),
    narration: String(s.accounting.narration),
    ...(s.accounting.ledgers as Record<string, string>),
  });
  const [wa, setWa] = useState({
    staff: s.whatsapp.staffAlertNumbers.join(", "),
    templates: Object.fromEntries(
      TEMPLATE_KEYS.map((k) => [k, s.whatsapp.templates[k]?.name ?? ""]),
    ),
    language: Object.values(s.whatsapp.templates)[0]?.language ?? "en",
  });
  const [al, setAl] = useState({
    dailySummary: Boolean(s.alerts.dailySummary),
    dailySummaryAt: String(s.alerts.dailySummaryAt ?? "20:00"),
    bridgeOffline: Boolean(s.alerts.bridgeOffline),
    bridgeOfflineMinutes: String(s.alerts.bridgeOfflineMinutes ?? 15),
    businessHoursStart: String(s.alerts.businessHoursStart ?? "09:00"),
    businessHoursEnd: String(s.alerts.businessHoursEnd ?? "21:00"),
  });
  const [bridgeKey, setBridgeKey] = useState<string | null>(null);

  const save = (label: string, body: Json) => async () => {
    try {
      await patch("/api/admin/settings", body);
      toast(`${label} saved`);
      reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  const text = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    help?: string,
  ) => (
    <Field id={id} label={label} help={help}>
      <input id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
  const check = (label: string, value: boolean, onChange: (v: boolean) => void) => (
    <label className="toggle">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
  return (
    <div className="stack">
      {!editable ? <p className="notice info">Only the owner can change settings.</p> : null}
      <Section
        title="Business"
        editable={editable}
        onSave={save("Business", {
          business: {
            name: b.name,
            initials: b.initials,
            whatsappNumber: b.whatsappNumber || null,
            phone: b.phone || null,
            address: b.address,
            gstin: b.gstin || null,
            stateCode: b.stateCode || null,
            showPrices: b.showPrices,
            pricingBasis: b.pricingBasis,
            minOrderValuePaise: parseRupees(b.minOrder || "0"),
            cutoffNote: b.cutoffNote || null,
          },
        })}
      >
        <div className="form-grid">
          {text("s-name", "Business name", b.name, (v) => setB({ ...b, name: v }))}
          {text("s-initials", "Initials (logo)", b.initials, (v) => setB({ ...b, initials: v }))}
          {text("s-wa", "Customer-facing WhatsApp number", b.whatsappNumber, (v) =>
            setB({ ...b, whatsappNumber: v }),
          )}
          {text("s-phone", "Phone", b.phone, (v) => setB({ ...b, phone: v }))}
          {text("s-gstin", "GSTIN", b.gstin, (v) => setB({ ...b, gstin: v }))}
          <Field id="s-state" label="State">
            <select
              id="s-state"
              className="select"
              value={b.stateCode}
              onChange={(e) => setB({ ...b, stateCode: e.target.value })}
            >
              <option value="">Choose your state…</option>
              {GST_STATES.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.code} · {st.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="s-basis" label="Prices are">
            <select
              id="s-basis"
              className="select"
              value={b.pricingBasis}
              onChange={(e) => setB({ ...b, pricingBasis: e.target.value })}
            >
              <option value="exclusive">Before GST (price + GST)</option>
              <option value="inclusive">Including GST</option>
            </select>
          </Field>
          {text("s-min", "Minimum order value (₹)", b.minOrder, (v) => setB({ ...b, minOrder: v }))}
        </div>
        {text("s-address", "Address (printed on invoices)", b.address, (v) =>
          setB({ ...b, address: v }),
        )}
        {text("s-cutoff", "Cut-off note shown in the shop", b.cutoffNote, (v) =>
          setB({ ...b, cutoffNote: v }),
        )}
        {check("Show prices to customers", b.showPrices, (v) => setB({ ...b, showPrices: v }))}
      </Section>

      <Section
        title="Invoicing"
        editable={editable}
        onSave={save("Invoicing", {
          invoicing: { ...inv, signatoryName: inv.signatoryName || null },
        })}
      >
        <div className="form-grid">
          {text("i-prefix", "Invoice prefix", String(inv.invoicePrefix ?? ""), (v) =>
            setInv({ ...inv, invoicePrefix: v }),
          )}
          {text(
            "i-format",
            "Invoice number format",
            String(inv.invoiceFormat ?? ""),
            (v) => setInv({ ...inv, invoiceFormat: v }),
            "Max 16 characters, e.g. {prefix}/{fy}/{seq:0000}",
          )}
          {text("i-rprefix", "Receipt prefix", String(inv.receiptPrefix ?? ""), (v) =>
            setInv({ ...inv, receiptPrefix: v }),
          )}
          {text("i-rformat", "Receipt number format", String(inv.receiptFormat ?? ""), (v) =>
            setInv({ ...inv, receiptFormat: v }),
          )}
          {text("i-sign", "Authorised signatory", String(inv.signatoryName ?? ""), (v) =>
            setInv({ ...inv, signatoryName: v }),
          )}
        </div>
        {text("i-terms", "Terms printed on invoices", String(inv.terms ?? ""), (v) =>
          setInv({ ...inv, terms: v }),
        )}
        {check("Round invoices to the nearest rupee", Boolean(inv.roundOff), (v) =>
          setInv({ ...inv, roundOff: v }),
        )}
        {check(
          "E-invoicing applies to this business (turnover above the legal threshold)",
          Boolean(inv.eInvoiceApplies),
          (v) => setInv({ ...inv, eInvoiceApplies: v }),
        )}
      </Section>

      <Section
        title="Collections"
        editable={editable}
        onSave={save("Collections", {
          collections: {
            upiVpa: col.upiVpa || null,
            upiPayeeName: col.upiPayeeName || null,
            defaultCreditDays: Number(col.defaultCreditDays),
            creditHoldOverdueDays: Number(col.creditHoldOverdueDays),
            reminders: {
              enabled: col.remindersEnabled,
              minDaysBetween: Number(col.minDaysBetween),
              quietStart: col.quietStart,
              quietEnd: col.quietEnd,
            },
          },
        })}
      >
        <div className="form-grid">
          {text(
            "c-vpa",
            "Business UPI ID",
            col.upiVpa,
            (v) => setCol({ ...col, upiVpa: v }),
            "Use a business/merchant UPI ID; some apps block amount-filled links for personal IDs.",
          )}
          {text("c-payee", "Payee name", col.upiPayeeName, (v) =>
            setCol({ ...col, upiPayeeName: v }),
          )}
          {text("c-days", "Default credit days", col.defaultCreditDays, (v) =>
            setCol({ ...col, defaultCreditDays: v }),
          )}
          {text(
            "c-hold",
            "Suggest credit hold after (days overdue)",
            col.creditHoldOverdueDays,
            (v) => setCol({ ...col, creditHoldOverdueDays: v }),
          )}
          {text("c-gap", "Days between reminders", col.minDaysBetween, (v) =>
            setCol({ ...col, minDaysBetween: v }),
          )}
          {text("c-start", "Send reminders from (IST)", col.quietStart, (v) =>
            setCol({ ...col, quietStart: v }),
          )}
          {text("c-end", "until (IST)", col.quietEnd, (v) => setCol({ ...col, quietEnd: v }))}
        </div>
        {check("Send automatic payment reminders on WhatsApp", col.remindersEnabled, (v) =>
          setCol({ ...col, remindersEnabled: v }),
        )}
      </Section>

      <Section
        title="Accounting"
        editable={editable}
        onSave={save("Accounting", {
          accounting: {
            mode: acc.mode,
            company: acc.company,
            salesVoucherType: acc.salesVoucherType,
            receiptVoucherType: acc.receiptVoucherType,
            billWise: acc.billWise,
            dateMode: acc.dateMode,
            fixedDate: acc.fixedDate || null,
            signConvention: acc.signConvention,
            narration: acc.narration,
            ledgers: Object.fromEntries(
              LEDGER_KEYS.map((k) => [k, String((acc as Record<string, unknown>)[k] ?? "")]),
            ),
          },
        })}
      >
        <p className="small muted">
          Transport: <strong>{data.deployment.tallyTransport}</strong> (set by the server's
          configuration). Names must match Tally exactly, including case.
        </p>
        <div className="form-grid">
          <Field id="a-mode" label="Books">
            <select
              id="a-mode"
              className="select"
              value={acc.mode}
              onChange={(e) => setAcc({ ...acc, mode: e.target.value })}
            >
              <option value="tally">TallyPrime (sync vouchers)</option>
              <option value="none">No accounting system (our invoice is final)</option>
            </select>
          </Field>
          {text("a-company", "Tally company", acc.company, (v) => setAcc({ ...acc, company: v }))}
          {text("a-svt", "Sales voucher type", acc.salesVoucherType, (v) =>
            setAcc({ ...acc, salesVoucherType: v }),
          )}
          {text("a-rvt", "Receipt voucher type", acc.receiptVoucherType, (v) =>
            setAcc({ ...acc, receiptVoucherType: v }),
          )}
          {LEDGER_KEYS.map((k) =>
            text(
              `a-l-${k}`,
              `${k === "roundOff" ? "Round off" : k === "bankTransfer" ? "Bank transfer" : k.toUpperCase()} ledger`,
              String((acc as Record<string, unknown>)[k] ?? ""),
              (v) => setAcc({ ...acc, [k]: v }),
            ),
          )}
          <Field id="a-date" label="Voucher date">
            <select
              id="a-date"
              className="select"
              value={acc.dateMode}
              onChange={(e) => setAcc({ ...acc, dateMode: e.target.value })}
            >
              <option value="invoice">Invoice date</option>
              <option value="fixed">Fixed date (TallyPrime EDU)</option>
            </select>
          </Field>
          {acc.dateMode === "fixed"
            ? text("a-fixed", "Fixed date (YYYY-MM-DD)", acc.fixedDate, (v) =>
                setAcc({ ...acc, fixedDate: v }),
              )
            : null}
          <Field
            id="a-sign"
            label="Amount sign convention"
            help="Keep 'verified' unless Tally shows the party as Cr (see the owner checklist)."
          >
            <select
              id="a-sign"
              className="select"
              value={acc.signConvention}
              onChange={(e) => setAcc({ ...acc, signConvention: e.target.value })}
            >
              <option value="tally-export">
                Party Dr, Sales Cr, as Tally records it (default)
              </option>
              <option value="legacy">Legacy (inverted: party Cr; do not use)</option>
            </select>
          </Field>
          {text(
            "a-narr",
            "Narration",
            acc.narration,
            (v) => setAcc({ ...acc, narration: v }),
            "{order} and {source} are filled in.",
          )}
        </div>
        {check(
          "Bill-wise details (party maintains bill-by-bill balances in Tally)",
          acc.billWise,
          (v) => setAcc({ ...acc, billWise: v }),
        )}
      </Section>

      {can("bridge.manage") && acc.mode === "tally" ? (
        <section className="card stack">
          <h2>Tally bridge key</h2>
          <p className="small muted">
            The bridge on the Tally PC uses this key. Creating a new one stops the old key working.
          </p>
          {bridgeKey ? (
            <p className="notice info">
              Copy this now; it won't be shown again: <code className="mono">{bridgeKey}</code>
            </p>
          ) : null}
          <div>
            <Button
              onClick={() =>
                void post<{ key: string }>("/api/admin/sync/bridge-key")
                  .then((r) => setBridgeKey(r.key))
                  .catch((e: unknown) => toast(errorText(e), "bad"))
              }
            >
              Create new bridge key
            </Button>
          </div>
        </section>
      ) : null}

      <Section
        title="WhatsApp"
        editable={editable}
        onSave={save("WhatsApp", {
          whatsapp: {
            staffAlertNumbers: wa.staff
              .split(/[,;]/)
              .map((x) => x.trim())
              .filter(Boolean),
            templates: Object.fromEntries(
              Object.entries(wa.templates)
                .filter(([, n]) => n.trim())
                .map(([k, n]) => [k, { name: n.trim(), language: wa.language }]),
            ),
          },
        })}
      >
        <p className="small muted">
          Provider: <strong>{data.deployment.whatsappProvider}</strong> · Graph API{" "}
          {data.deployment.graphVersion}. Template names must be approved by Meta (texts in
          docs/WHATSAPP.md).
        </p>
        {text(
          "w-staff",
          "Staff alert numbers",
          wa.staff,
          (v) => setWa({ ...wa, staff: v }),
          "Comma separated; they get new-order and payment alerts.",
        )}
        {text("w-lang", "Template language code", wa.language, (v) =>
          setWa({ ...wa, language: v }),
        )}
        <div className="form-grid">
          {TEMPLATE_KEYS.map((k) =>
            text(`w-t-${k}`, k.replace(/_/g, " "), wa.templates[k] ?? "", (v) =>
              setWa({ ...wa, templates: { ...wa.templates, [k]: v } }),
            ),
          )}
        </div>
      </Section>

      <Section
        title="Alerts"
        editable={editable}
        onSave={save("Alerts", {
          alerts: {
            dailySummary: al.dailySummary,
            dailySummaryAt: al.dailySummaryAt,
            bridgeOffline: al.bridgeOffline,
            bridgeOfflineMinutes: Number(al.bridgeOfflineMinutes),
            businessHoursStart: al.businessHoursStart,
            businessHoursEnd: al.businessHoursEnd,
          },
        })}
      >
        <p className="small muted">
          Sent on WhatsApp to the staff alert numbers above
          {wa.staff.trim() ? "" : " (none yet, so nothing is sent)"}.
        </p>
        {check(
          "Daily summary: today's orders, waiting for review, sync problems, overdue",
          al.dailySummary,
          (v) => setAl({ ...al, dailySummary: v }),
        )}
        <div className="form-grid">
          {text("al-at", "Daily summary at (IST)", al.dailySummaryAt, (v) =>
            setAl({ ...al, dailySummaryAt: v }),
          )}
        </div>
        {check("Tell me when the Tally PC or bridge goes offline", al.bridgeOffline, (v) =>
          setAl({ ...al, bridgeOffline: v }),
        )}
        <div className="form-grid">
          {text(
            "al-min",
            "After minutes offline",
            al.bridgeOfflineMinutes,
            (v) => setAl({ ...al, bridgeOfflineMinutes: v }),
            "5 to 240",
          )}
          {text("al-from", "Business hours from (IST)", al.businessHoursStart, (v) =>
            setAl({ ...al, businessHoursStart: v }),
          )}
          {text("al-to", "until (IST)", al.businessHoursEnd, (v) =>
            setAl({ ...al, businessHoursEnd: v }),
          )}
        </div>
      </Section>
    </div>
  );
}
