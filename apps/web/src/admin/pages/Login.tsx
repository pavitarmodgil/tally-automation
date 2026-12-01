import { useState } from "react";
import { Button, Field } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { errorText } from "../lib.tsx";

export function LoginPage({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/api/admin/login", { username, password });
      onLoggedIn();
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
        <h1>Sign in</h1>
        <p className="muted small">
          Staff and owners only. Customers order from the link we send on WhatsApp.
        </p>
        <Field id="login-user" label="Username">
          <input
            id="login-user"
            className="input"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </Field>
        <Field id="login-pass" label="Password" error={error ?? undefined}>
          <div className="input-with-action">
            <input
              id="login-pass"
              className="input"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? "true" : undefined}
              required
            />
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={show}
              aria-controls="login-pass"
              onClick={() => setShow(!show)}
            >
              {show ? "Hide" : "Show"}
            </Button>
          </div>
        </Field>
        <Button type="submit" variant="primary" block disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
