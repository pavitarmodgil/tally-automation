import { useState } from "react";
import { Button } from "../../components/ui.tsx";
import { Loaded, PageHeader, fmtDateTime, useLoad } from "../lib.tsx";

interface Entry {
  id: string;
  at: string;
  actor: { kind: string; name: string };
  action: string;
  entity: { type: string; id: string };
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

/** Append-only audit log (owner). */
export function AuditPage() {
  const [action, setAction] = useState("");
  const [query, setQuery] = useState("");
  const state = useLoad<{ entries: Entry[] }>(
    `/api/admin/audit?limit=200${query ? `&action=${encodeURIComponent(query)}` : ""}`,
  );
  return (
    <>
      <PageHeader title="Audit log">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(action);
          }}
        >
          <label htmlFor="au-action" className="sr-only">
            Action starts with
          </label>
          <input
            id="au-action"
            className="input"
            placeholder="e.g. order. or settings"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
          <Button type="submit">Filter</Button>
        </form>
      </PageHeader>
      <Loaded state={state}>
        {(d) => (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>What</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {d.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="small muted nowrap">{fmtDateTime(e.at)}</td>
                    <td className="small nowrap">{e.actor.name}</td>
                    <td>
                      <span className="mono small">{e.action}</span>
                      <div className="muted small">
                        {e.entity.type} {e.entity.id.slice(0, 8)}
                      </div>
                    </td>
                    <td className="small">
                      {e.after
                        ? Object.keys(e.after)
                            .slice(0, 4)
                            .map((k) => (
                              <div key={k}>
                                <strong>{k}</strong>: {JSON.stringify(e.before?.[k] ?? null)} →{" "}
                                {JSON.stringify(e.after?.[k])}
                              </div>
                            ))
                        : e.meta
                          ? JSON.stringify(e.meta)
                          : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
    </>
  );
}
