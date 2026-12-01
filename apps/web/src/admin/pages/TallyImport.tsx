/**
 * Import from Tally (V-1.15): fetch stock items and Sundry Debtors through the bridge, review
 * what is new or changed, and import the selected rows. Nothing in Tally changes, and nothing
 * in the app is deleted.
 */
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  Loader2,
  PlugZap,
} from "lucide-react";
import { Button, StatusChip, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { Link } from "../../lib/router.tsx";
import { Loaded, PageHeader, errorText, relative, useAdmin, useLoad } from "../lib.tsx";

interface Change {
  field: string;
  label: string;
  from: string;
  to: string;
}
interface Row {
  name: string;
  status: "new" | "changed";
  summary: string;
  changes: Change[];
  problem?: string;
  notes: string[];
  similarTo?: string;
}
interface Section {
  rows: Row[];
  same: number;
  missing: string[];
}
export interface ImportView {
  requestedAt: string | null;
  fetchedAt: string | null;
  waiting: boolean;
  bridge: { online: boolean; agentVersion: string | null };
  /** Tally refused the last fetch; absent from older APIs. */
  error?: string | null;
  items: Section;
  customers: Section;
}
interface ApplyResult {
  created: { items: number; customers: number };
  updated: { items: number; customers: number };
  skipped: string[];
  failed: Array<{ name: string; error: string }>;
}

type Kind = "items" | "customers";
const key = (kind: Kind, name: string) => `${kind}:${name}`;
const importable = (kind: Kind, s: Section) =>
  s.rows.filter((r) => !r.problem).map((r) => key(kind, r.name));
/** Preselected: importable rows that do not look like a typo of an existing record. */
const preselected = (kind: Kind, s: Section) =>
  s.rows.filter((r) => !r.problem && !r.similarTo).map((r) => key(kind, r.name));

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function resultText(r: ApplyResult): string {
  const parts = [
    r.created.items ? `${count(r.created.items, "new item")}` : "",
    r.updated.items ? `${count(r.updated.items, "item")} updated` : "",
    r.created.customers ? `${count(r.created.customers, "new customer")}` : "",
    r.updated.customers ? `${count(r.updated.customers, "customer")} updated` : "",
  ].filter(Boolean);
  return parts.length ? `Imported ${parts.join(", ")}.` : "Nothing was imported.";
}

function ImportRowView({
  kind,
  row,
  checked,
  onToggle,
}: {
  kind: Kind;
  row: Row;
  checked: boolean;
  onToggle: () => void;
}) {
  const id = `imp-${kind}-${row.name}`;
  return (
    <li className={`imp-row${row.problem ? " blocked" : ""}`}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={Boolean(row.problem)}
        onChange={onToggle}
      />
      <label htmlFor={id} className="grow">
        <span className="imp-name">{row.name}</span>{" "}
        {row.problem ? (
          <StatusChip tone="bad">Can’t import</StatusChip>
        ) : row.status === "new" ? (
          <StatusChip tone="good">New</StatusChip>
        ) : (
          <StatusChip tone="review">Changed</StatusChip>
        )}
        {row.summary ? <span className="imp-detail small muted">{row.summary}</span> : null}
        {row.changes.map((c) => (
          <span key={c.field} className="imp-detail small">
            {c.label}: <span className="muted">{c.from}</span> → <strong>{c.to}</strong>
          </span>
        ))}
        {row.problem ? <span className="imp-detail small bad-text">{row.problem}</span> : null}
        {row.notes.map((n) => (
          <span key={n} className="imp-detail small warn-text">
            {n}
          </span>
        ))}
      </label>
    </li>
  );
}

function SectionCard({
  kind,
  title,
  section,
  noun,
  selected,
  setSelected,
}: {
  kind: Kind;
  title: string;
  section: Section;
  noun: string;
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
}) {
  const keys = importable(kind, section);
  const picked = keys.filter((k) => selected.has(k)).length;
  const counts = {
    new: section.rows.filter((r) => r.status === "new" && !r.problem).length,
    changed: section.rows.filter((r) => r.status === "changed").length,
    blocked: section.rows.filter((r) => r.problem).length,
  };
  const toggleAll = () => {
    const next = new Set(selected);
    for (const k of keys) {
      if (picked === keys.length) next.delete(k);
      else next.add(k);
    }
    setSelected(next);
  };
  const headId = `imp-head-${kind}`;
  return (
    <section className="card stack" aria-labelledby={headId}>
      <div className="row wrap imp-head">
        <h2 id={headId} className="grow">
          {title}
        </h2>
        <span className="small muted">
          {[
            counts.new ? `${counts.new} new` : "",
            counts.changed ? `${counts.changed} changed` : "",
            counts.blocked ? `${counts.blocked} can’t import` : "",
            `${section.same} already match`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {section.rows.length ? (
        <>
          {keys.length > 1 ? (
            <label className="row imp-all">
              <input
                type="checkbox"
                checked={picked === keys.length}
                ref={(el) => {
                  if (el) el.indeterminate = picked > 0 && picked < keys.length;
                }}
                onChange={toggleAll}
              />
              Select all {keys.length}
            </label>
          ) : null}
          <ul className="list">
            {section.rows.map((r) => (
              <ImportRowView
                key={r.name}
                kind={kind}
                row={r}
                checked={selected.has(key(kind, r.name))}
                onToggle={() => {
                  const next = new Set(selected);
                  const k = key(kind, r.name);
                  if (next.has(k)) next.delete(k);
                  else next.add(k);
                  setSelected(next);
                }}
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">Everything already matches Tally.</p>
      )}
      {section.missing.length ? (
        <details className="imp-missing">
          <summary>
            <ChevronRight size={16} aria-hidden="true" className="chev" />
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {count(section.missing.length, noun)} in the app{" "}
              {section.missing.length === 1 ? "is" : "are"} not in Tally
            </span>
          </summary>
          <p className="small muted">
            Orders using these will fail to sync. Fix the Tally name here, or create them in Tally.
            Nothing is deleted.
          </p>
          <p className="small">{section.missing.join(", ")}</p>
        </details>
      ) : null}
    </section>
  );
}

export function TallyImportPage() {
  const { can } = useAdmin();
  const toast = useToast();
  const state = useLoad<ImportView>("/api/admin/tally-import");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const canCustomers = can("customers.manage");
  const data = state.data;

  // Poll while the bridge has not answered yet.
  const waiting = data?.waiting ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(state.reload, 3_000);
    return () => clearInterval(timer);
  }, [waiting, state.reload]);

  // A newly fetched list selects every importable row (once per list, not on every reload).
  const fetchedAt = data?.fetchedAt ?? null;
  const [seen, setSeen] = useState<string | null>(null);
  if (data && fetchedAt && fetchedAt !== seen) {
    setSeen(fetchedAt);
    setSelected(
      new Set([
        ...preselected("items", data.items),
        ...(canCustomers ? preselected("customers", data.customers) : []),
      ]),
    );
  }

  const picked = useMemo(() => {
    const items: string[] = [];
    const customers: string[] = [];
    for (const k of selected) {
      const [kind, ...rest] = k.split(":");
      (kind === "items" ? items : customers).push(rest.join(":"));
    }
    return { items, customers: canCustomers ? customers : [] };
  }, [selected, canCustomers]);
  const total = picked.items.length + picked.customers.length;

  const fetchNow = async () => {
    setResult(null);
    try {
      state.setData(await post<ImportView>("/api/admin/tally-import/request"));
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  const apply = async () => {
    setBusy(true);
    try {
      const r = await post<ApplyResult>("/api/admin/tally-import/apply", picked);
      setResult(r);
      setSelected(new Set());
      state.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Import from Tally">
        <Button variant="primary" onClick={() => void fetchNow()} disabled={waiting}>
          <Download size={16} aria-hidden="true" /> {fetchedAt ? "Fetch again" : "Fetch from Tally"}
        </Button>
      </PageHeader>
      <Loaded state={state}>
        {(v) => (
          <div className="stack imp-page">
            <p className="muted">
              Bring stock items and Sundry Debtors from Tally so nobody types them twice. You choose
              what to import. Nothing in Tally changes.
            </p>
            {!v.bridge.online ? (
              <div className="notice bad">
                <PlugZap size={18} aria-hidden="true" />
                <div>
                  <strong>The bridge is not connected.</strong>{" "}
                  <span className="small">
                    Start it on the Tally PC with Tally open; see{" "}
                    <Link to="/admin/sync">Accounting sync</Link>.
                  </span>
                </div>
              </div>
            ) : null}
            {v.waiting ? (
              <div className="notice info" role="status">
                <Loader2 size={18} aria-hidden="true" className="spin" />
                <div>
                  <strong>Waiting for the bridge…</strong>
                  <div className="small">
                    It reads Tally on its next round (usually under a minute). Asked{" "}
                    {relative(v.requestedAt)}.
                    {v.bridge.agentVersion && v.bridge.agentVersion < "1.1"
                      ? ` This bridge (${v.bridge.agentVersion}) is too old to import; update it to 1.1 or later.`
                      : ""}
                  </div>
                </div>
              </div>
            ) : null}
            {result ? (
              <div className={`notice ${result.failed.length ? "bad" : "info"}`} role="status">
                {result.failed.length ? (
                  <AlertTriangle size={18} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={18} aria-hidden="true" />
                )}
                <div>
                  <strong>{resultText(result)}</strong>
                  {result.created.items ? (
                    <div className="small">
                      New items are hidden from customers until they have a price:{" "}
                      <Link to="/admin/catalog">open the catalog</Link>.
                    </div>
                  ) : null}
                  {result.failed.map((f) => (
                    <div key={f.name} className="small">
                      {f.name}: {f.error}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {v.fetchedAt && v.error ? (
              <div className="notice bad" role="alert">
                <AlertTriangle size={18} aria-hidden="true" />
                <div>
                  <strong>Tally did not send the lists</strong>
                  <div className="small">Tally answered: “{v.error}”</div>
                  <div className="small">
                    Open the company in Tally, and check that{" "}
                    <Link to="/admin/settings">Settings → Accounting → Tally company</Link> matches
                    its name exactly. Then press <strong>Fetch again</strong>.
                  </div>
                </div>
              </div>
            ) : v.fetchedAt ? (
              <>
                <p className="small muted">Fetched from Tally {relative(v.fetchedAt)}.</p>
                <SectionCard
                  kind="items"
                  title="Stock items"
                  noun="item"
                  section={v.items}
                  selected={selected}
                  setSelected={setSelected}
                />
                {canCustomers ? (
                  <SectionCard
                    kind="customers"
                    title="Customers (Sundry Debtors)"
                    noun="customer"
                    section={v.customers}
                    selected={selected}
                    setSelected={setSelected}
                  />
                ) : (
                  <p className="small muted">Importing customers needs a manager or owner.</p>
                )}
                <div className="imp-bar">
                  <span className="grow small">
                    {total ? `${count(total, "row")} selected` : "Nothing selected"}
                  </span>
                  <Button variant="primary" disabled={!total || busy} onClick={() => void apply()}>
                    {busy ? "Importing…" : `Import ${total || ""}`.trim()}
                  </Button>
                </div>
              </>
            ) : !v.waiting ? (
              <div className="card stack">
                <h2>Nothing fetched yet</h2>
                <p className="muted">
                  Press <strong>Fetch from Tally</strong>. The bridge reads the lists on its next
                  round; you then review every change before anything is imported.
                </p>
              </div>
            ) : null}
          </div>
        )}
      </Loaded>
    </>
  );
}
