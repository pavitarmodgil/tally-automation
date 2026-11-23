import { useState } from "react";
import { Button, Field, Sheet, useToast } from "../../components/ui.tsx";
import { patch, post } from "../../lib/api.ts";
import { Loaded, PageHeader, errorText, useAdmin, useLoad } from "../lib.tsx";

interface User {
  id: string;
  username: string;
  name: string;
  role: string;
  active: boolean;
}

const ROLES = [
  ["owner", "Owner: everything"],
  ["manager", "Manager: orders, customers, catalog, prices, discounts"],
  ["staff", "Order desk: review, approve, receipts, dispatch"],
  ["salesman", "Salesman: own customers' orders and collections"],
] as const;

export function UsersPage() {
  const { me } = useAdmin();
  const toast = useToast();
  const state = useLoad<{ users: User[] }>("/api/admin/users");
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ username: "", name: "", role: "staff", password: "" });
  const [error, setError] = useState<string | null>(null);
  const update = async (u: User, body: Record<string, unknown>) => {
    try {
      await patch(`/api/admin/users/${u.id}`, body);
      state.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <>
      <PageHeader title="Users">
        <Button variant="primary" onClick={() => setAdding(true)}>
          Add user
        </Button>
      </PageHeader>
      <Loaded state={state}>
        {(d) => (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Active</th>
                  <th>
                    <span className="sr-only">Sessions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td className="mono">{u.username}</td>
                    <td>
                      <label className="sr-only" htmlFor={`role-${u.id}`}>
                        Role for {u.name}
                      </label>
                      <select
                        id={`role-${u.id}`}
                        className="select"
                        value={u.role}
                        disabled={u.id === me.user.id}
                        onChange={(e) => void update(u, { role: e.target.value })}
                      >
                        {ROLES.map(([r]) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${u.name} active`}
                        checked={u.active}
                        disabled={u.id === me.user.id}
                        onChange={() => void update(u, { active: !u.active })}
                      />
                    </td>
                    <td>
                      {u.id === me.user.id ? null : (
                        <Button
                          size="sm"
                          aria-label={`Sign ${u.name} out everywhere`}
                          onClick={() =>
                            void post<{ revoked: number }>(`/api/admin/users/${u.id}/sign-out`)
                              .then((r) =>
                                toast(
                                  r.revoked
                                    ? `${u.name} was signed out on ${r.revoked} browser${r.revoked === 1 ? "" : "s"}.`
                                    : `${u.name} was not signed in anywhere.`,
                                ),
                              )
                              .catch((err: unknown) => toast(errorText(err), "bad"))
                          }
                        >
                          Sign out everywhere
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
      {adding ? (
        <Sheet title="Add user" onClose={() => setAdding(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/admin/users", f)
                .then(() => {
                  toast("User added. Share the password with them in person.");
                  setAdding(false);
                  setF({ username: "", name: "", role: "staff", password: "" });
                  state.reload();
                })
                .catch((err: unknown) => setError(errorText(err)));
            }}
          >
            <Field id="u-name" label="Full name">
              <input
                id="u-name"
                className="input"
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
                required
              />
            </Field>
            <Field id="u-username" label="Username">
              <input
                id="u-username"
                className="input"
                value={f.username}
                onChange={(e) => setF({ ...f, username: e.target.value })}
                required
              />
            </Field>
            <Field id="u-role" label="Role">
              <select
                id="u-role"
                className="select"
                value={f.role}
                onChange={(e) => setF({ ...f, role: e.target.value })}
              >
                {ROLES.map(([r, label]) => (
                  <option key={r} value={r}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              id="u-pass"
              label="Temporary password"
              help="At least 10 characters."
              error={error ?? undefined}
            >
              <input
                id="u-pass"
                className="input"
                type="password"
                autoComplete="new-password"
                value={f.password}
                onChange={(e) => setF({ ...f, password: e.target.value })}
                required
              />
            </Field>
            <Button type="submit" variant="primary">
              Add user
            </Button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
