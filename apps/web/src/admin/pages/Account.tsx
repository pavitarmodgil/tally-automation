/** My account (V-2.6): change your password, and see and end the places you're signed in. */
import { useState } from "react";
import { Laptop, LogOut } from "lucide-react";
import { Button, Field, StatusChip, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { Loaded, PageHeader, errorText, relative, useAdmin, useLoad } from "../lib.tsx";

export interface SessionRow {
  id: string;
  device: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

function PasswordForm() {
  const toast = useToast();
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (f.next !== f.again) {
      setError("The two new passwords are different.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await post("/api/admin/password", { currentPassword: f.current, newPassword: f.next });
      setF({ current: "", next: "", again: "" });
      toast("Password changed. Other browsers were signed out.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const input = (id: string, key: keyof typeof f, auto: string) => (
    <input
      id={id}
      className="input"
      type="password"
      autoComplete={auto}
      value={f[key]}
      onChange={(e) => setF({ ...f, [key]: e.target.value })}
      required
    />
  );
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Change password</h2>
      <div className="form-grid">
        <Field id="pw-current" label="Current password">
          {input("pw-current", "current", "current-password")}
        </Field>
        <Field id="pw-new" label="New password" help="At least 10 characters">
          {input("pw-new", "next", "new-password")}
        </Field>
        <Field id="pw-again" label="New password again" error={error ?? undefined}>
          {input("pw-again", "again", "new-password")}
        </Field>
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Changing…" : "Change password"}
        </Button>
      </div>
    </form>
  );
}

export function AccountPage() {
  const { me } = useAdmin();
  const toast = useToast();
  const state = useLoad<{ sessions: SessionRow[] }>("/api/admin/sessions");
  const act = async (label: string, path: string) => {
    try {
      state.setData(await post<{ sessions: SessionRow[] }>(path));
      toast(label);
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <>
      <PageHeader title="My account" />
      <div className="stack">
        <p className="muted">
          {me.user.name} · <span className="mono">{me.user.username}</span> · {me.user.role}
        </p>
        <PasswordForm />
        <section className="card stack" aria-labelledby="sessions-head">
          <div className="row wrap">
            <h2 id="sessions-head" className="grow">
              Where you're signed in
            </h2>
            <Button
              size="sm"
              onClick={() =>
                void act("Signed out everywhere else", "/api/admin/sessions/revoke-others")
              }
            >
              Sign out everywhere else
            </Button>
          </div>
          <p className="small muted">
            Sign out a browser you don't recognise, then change your password. The owner gets a
            WhatsApp when your account signs in from a new browser.
          </p>
          <Loaded state={state}>
            {(d) => (
              <ul className="list">
                {d.sessions.map((s) => (
                  <li key={s.id} className="row session-row">
                    <Laptop size={18} aria-hidden="true" />
                    <div className="grow">
                      <div>
                        <strong>{s.device}</strong>{" "}
                        {s.current ? <StatusChip tone="good">This browser</StatusChip> : null}
                      </div>
                      <div className="small muted">
                        Signed in {relative(s.createdAt)} · last active {relative(s.lastSeenAt)}
                        {s.ip ? ` · ${s.ip}` : ""}
                      </div>
                    </div>
                    {s.current ? null : (
                      <Button
                        size="sm"
                        aria-label={`Sign out ${s.device}, last active ${relative(s.lastSeenAt)}`}
                        onClick={() =>
                          void act(`Signed out ${s.device}`, `/api/admin/sessions/${s.id}/revoke`)
                        }
                      >
                        <LogOut size={14} aria-hidden="true" /> Sign out
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Loaded>
        </section>
      </div>
    </>
  );
}
