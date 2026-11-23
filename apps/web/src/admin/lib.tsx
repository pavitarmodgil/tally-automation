/**
 * Admin helpers: session context with permissions, a data-loading hook, and small
 * layout pieces shared by the admin pages.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { formatINR, stateName } from "@tally/core";
import { Button, EmptyState, Skeleton } from "../components/ui.tsx";
import { ApiError, get } from "../lib/api.ts";

export interface AdminMe {
  user: {
    id: string;
    username: string;
    name: string;
    role: "owner" | "manager" | "staff" | "salesman";
  };
  permissions: string[];
  business: { name: string; initials: string };
  accountingMode: "tally" | "none";
  rejectReasons: string[];
  demo: boolean;
  simulator: boolean;
  /** The owner finished (or skipped) the setup checklist. */
  setupComplete?: boolean;
}

export const AdminContext = createContext<{ me: AdminMe; logout: () => void } | null>(null);

export function useAdmin() {
  const v = useContext(AdminContext);
  if (!v) throw new Error("useAdmin outside AdminApp");
  return { ...v, can: (p: string) => v.me.permissions.includes(p) };
}

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    get<T>(path)
      .then((d) => {
        if (live) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e)));
      });
    return () => {
      live = false;
    };
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload, setData };
}

/** Render loading / error / data states consistently. */
export function Loaded<T>({
  state,
  children,
}: {
  state: { data: T | null; error: ApiError | null; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  if (state.error) {
    return (
      <EmptyState title={state.error.message}>
        <Button onClick={state.reload}>Try again</Button>
      </EmptyState>
    );
  }
  if (!state.data) {
    return (
      <div className="stack" aria-busy="true">
        <Skeleton height={36} />
        <Skeleton height={36} />
        <Skeleton height={36} />
      </div>
    );
  }
  return <>{children(state.data)}</>;
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      {children ? <div className="row wrap">{children}</div> : null}
    </div>
  );
}

export const rupees = (paise: number) => formatINR(paise);

const dt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const d = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? dt.format(new Date(iso)) : "—";
export const fmtDate = (iso: string | null | undefined) =>
  iso ? d.format(new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso)) : "—";

export function relative(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const issues = e.details.issues as Array<{ path: string; message: string }> | undefined;
    return issues?.length
      ? `${e.message} ${issues.map((i) => `${i.path ? `${i.path}: ` : ""}${i.message}`).join("; ")}`
      : e.message;
  }
  return String(e);
}

/** "27" → "27 · Maharashtra" (GST state code with its name). */
export function stateLabel(code: string | undefined | null): string {
  if (!code) return "—";
  const name = stateName(code);
  return name ? `${code} · ${name}` : code;
}

export function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}
