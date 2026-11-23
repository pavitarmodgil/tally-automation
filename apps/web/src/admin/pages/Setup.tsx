/**
 * First-run setup (V-1.14): the claim page that creates the first owner, and the checklist
 * that walks a new distributor through business details, Tally, catalog, staff and WhatsApp.
 */
import { useState, type ChangeEvent, type ReactNode } from "react";
import { CheckCircle2, Circle, Copy, KeyRound } from "lucide-react";
import { Button, Field, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { Link } from "../../lib/router.tsx";
import { Loaded, PageHeader, errorText, fmtDateTime, useLoad } from "../lib.tsx";

// ── Claim: create the first owner ────────────────────────────────────────────────

export function SetupClaimPage({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({
    code: "",
    businessName: "",
    name: "",
    username: "",
    password: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/api/admin/setup/claim", form);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login">
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h1>Set up Tally Automation</h1>
        <p className="muted small">
          No one can sign in yet. Create the owner account. The setup code is in the server log, on
          the line that starts “First-run setup”.
        </p>
        <Field id="setup-code" label="Setup code" help="Like K7QM-2XRP-H9TD">
          <input
            id="setup-code"
            className="input mono"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            value={form.code}
            onChange={set("code")}
            required
          />
        </Field>
        <Field id="setup-business" label="Business name" help="Shown to customers and on invoices">
          <input
            id="setup-business"
            className="input"
            autoComplete="organization"
            value={form.businessName}
            onChange={set("businessName")}
            required
          />
        </Field>
        <Field id="setup-name" label="Your name">
          <input
            id="setup-name"
            className="input"
            autoComplete="name"
            value={form.name}
            onChange={set("name")}
            required
          />
        </Field>
        <Field id="setup-user" label="Username" help="3–32 letters, digits, . _ -">
          <input
            id="setup-user"
            className="input"
            autoComplete="username"
            autoCapitalize="none"
            value={form.username}
            onChange={set("username")}
            required
          />
        </Field>
        <Field
          id="setup-pass"
          label="Password"
          help="At least 10 characters"
          error={error ?? undefined}
        >
          <input
            id="setup-pass"
            className="input"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={set("password")}
            aria-invalid={error ? "true" : undefined}
            required
          />
        </Field>
        <Button type="submit" variant="primary" block disabled={busy}>
          {busy ? "Creating…" : "Create owner account"}
        </Button>
      </form>
    </main>
  );
}

// ── Checklist ──────────────────────────────────────────────────────────────────

interface Step {
  key: "business" | "tally" | "catalog" | "staff" | "whatsapp";
  title: string;
  done: boolean;
  status: string;
}
export interface Checklist {
  steps: Step[];
  doneCount: number;
  completedAt: string | null;
  accountingMode: "tally" | "none";
  transport: "bridge" | "direct";
  bridgeKeyCreated: boolean;
}

function BridgeKey({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const [key, setKey] = useState<string | null>(null);
  const create = async () => {
    try {
      const r = await post<{ key: string }>("/api/admin/sync/bridge-key");
      setKey(r.key);
      onCreated();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  if (!key)
    return (
      <Button onClick={() => void create()}>
        <KeyRound size={16} aria-hidden="true" /> Create bridge key
      </Button>
    );
  return (
    <div className="stack">
      <div className="notice info" role="status">
        <div>
          <strong>Copy this key now; it is not shown again.</strong>
          <div className="row wrap setup-key">
            <code className="mono">{key}</code>
            <Button
              size="sm"
              onClick={() =>
                void navigator.clipboard?.writeText(key).then(() => toast("Key copied"))
              }
            >
              <Copy size={14} aria-hidden="true" /> Copy
            </Button>
          </div>
          <div className="small">
            Put it in the bridge’s <span className="mono">.env</span> as{" "}
            <span className="mono">BRIDGE_KEY</span> on the Tally PC and start the bridge.
          </div>
        </div>
      </div>
    </div>
  );
}

function WhatsappTest({ onSent }: { onSent: (c: Checklist) => void }) {
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await post<{ test: { status: string; reason?: string }; checklist: Checklist }>(
        "/api/admin/setup/whatsapp-test",
        { phone },
      );
      onSent(r.checklist);
      toast(
        r.test.status === "sent" ? "Test message sent" : (r.test.reason ?? "Not sent"),
        r.test.status === "sent" ? "info" : "bad",
      );
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="row wrap setup-wa"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor="setup-wa-phone" className="sr-only">
        Your mobile number
      </label>
      <input
        id="setup-wa-phone"
        className="input"
        inputMode="tel"
        autoComplete="tel"
        placeholder="Your mobile, e.g. 98200 12345"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        required
      />
      <Button type="submit" disabled={busy}>
        {busy ? "Sending…" : "Send test"}
      </Button>
    </form>
  );
}

function StepCard({ n, step, children }: { n: number; step: Step; children: ReactNode }) {
  return (
    <li className={`card setup-step${step.done ? " done" : ""}`}>
      <div className="setup-mark" aria-hidden="true">
        {step.done ? <CheckCircle2 size={22} /> : <Circle size={22} />}
      </div>
      <div className="grow stack">
        <div>
          <h2>
            <span className="sr-only">Step {n}: </span>
            {step.title}
            <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
          </h2>
          <p className={`small ${step.done ? "muted" : ""}`}>{step.status}</p>
        </div>
        {children}
      </div>
    </li>
  );
}

export function SetupPage() {
  const toast = useToast();
  const state = useLoad<Checklist>("/api/admin/setup");
  const finish = async () => {
    try {
      state.setData(await post<Checklist>("/api/admin/setup/complete"));
      toast("Setup finished");
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <>
      <PageHeader title="Set up" />
      <Loaded state={state}>
        {(c) => {
          const help: Record<Step["key"], ReactNode> = {
            business: (
              <p className="small">
                Name, GSTIN, address and the WhatsApp number customers message. They appear on
                invoices and order links. <Link to="/admin/settings">Open Settings</Link>
              </p>
            ),
            tally:
              c.accountingMode === "none" ? (
                <p className="small muted">
                  Change it in <Link to="/admin/settings">Settings → Accounting</Link>.
                </p>
              ) : (
                <div className="stack">
                  <p className="small">
                    The bridge runs on the PC where Tally is open and sends vouchers to it.
                    {c.transport === "direct"
                      ? " This server talks to Tally directly, so no key is needed."
                      : " Create a key, install the bridge (docs: ACCOUNTING_INTEGRATION.md), and this step turns green when it calls in."}
                  </p>
                  {c.transport === "bridge" && !c.steps[1]!.done ? (
                    <BridgeKey onCreated={state.reload} />
                  ) : null}
                </div>
              ),
            catalog: (
              <div className="row wrap">
                {c.accountingMode === "tally" ? (
                  <Link className="btn btn-primary" to="/admin/import">
                    Import from Tally
                  </Link>
                ) : null}
                <Link className="btn" to="/admin/catalog">
                  Catalog (CSV)
                </Link>
                <Link className="btn" to="/admin/customers">
                  Customers (CSV)
                </Link>
              </div>
            ),
            staff: (
              <p className="small">
                Give your order desk, manager and salesmen their own sign-in.{" "}
                <Link to="/admin/users">Open Users</Link>
              </p>
            ),
            whatsapp: (
              <div className="stack">
                <p className="small">
                  Send “hi” from your phone to the business WhatsApp number first, then send the
                  test. (Without that, it needs the approved staff_alert template.)
                </p>
                <WhatsappTest onSent={state.setData} />
              </div>
            ),
          };
          return (
            <div className="stack setup-page">
              <p className="muted">
                {c.doneCount} of {c.steps.length} done. Each step turns green by itself when it is
                done, wherever you do it.
              </p>
              <ol className="list setup-steps">
                {c.steps.map((s, i) => (
                  <StepCard key={s.key} n={i + 1} step={s}>
                    {help[s.key]}
                  </StepCard>
                ))}
              </ol>
              {c.completedAt ? (
                <div className="notice info" role="status">
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <div>
                    <strong>Setup finished {fmtDateTime(c.completedAt)}.</strong>{" "}
                    <Link to="/admin">Go to the inbox</Link>
                  </div>
                </div>
              ) : (
                <div className="row wrap">
                  <Button variant="primary" onClick={() => void finish()}>
                    {c.doneCount === c.steps.length ? "Finish setup" : "Finish setup for now"}
                  </Button>
                  <span className="small muted">You can come back here from Settings.</span>
                </div>
              )}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
