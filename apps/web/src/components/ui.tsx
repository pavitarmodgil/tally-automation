/**
 * Shared components (§14): Button, IconButton, Field/Input, Stepper, StatusChip, Card,
 * Sheet, Dialog, Toasts, EmptyState, Skeleton, Money, Timeline.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { Minus, Plus, X } from "lucide-react";
import { formatINR, snapQty } from "@tally/core";
import { t } from "../i18n/en.ts";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "danger" | "ghost" | "default";
  size?: "sm" | "md";
  block?: boolean;
};

export function Button({
  variant = "default",
  size = "md",
  block,
  className = "",
  ...rest
}: ButtonProps) {
  const cls = [
    "btn",
    variant !== "default" ? `btn-${variant}` : "",
    size === "sm" ? "btn-sm" : "",
    block ? "btn-block" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <button type="button" className={cls} {...rest} />;
}

export function IconButton({
  label,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Field({
  label,
  help,
  error,
  children,
  id,
}: {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {help && !error ? (
        <span className="help" id={`${id}-help`}>
          {help}
        </span>
      ) : null}
      {error ? (
        <span className="error" id={`${id}-error`} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className="input" {...props} />;
}

export function Money({ paise, className = "" }: { paise: number; className?: string }) {
  return <span className={`money ${className}`}>{formatINR(paise)}</span>;
}

export type Tone = "review" | "approved" | "good" | "bad" | "neutral";

export function StatusChip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`chip ${tone === "neutral" ? "" : tone}`}>{children}</span>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

export function Skeleton({
  height = 16,
  width = "100%",
}: {
  height?: number;
  width?: number | string;
}) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon}
      <p>
        <strong>{title}</strong>
      </p>
      {children ? (
        <div className="stack" style={{ marginTop: 12, alignItems: "center" }}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface TimelineItem {
  at: string;
  title: string;
  detail?: string | undefined;
  tone?: "neutral" | "good" | "warn" | "bad" | undefined;
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  const fmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <ol className="timeline">
      {items.map((i, n) => (
        <li key={n} className={i.tone && i.tone !== "neutral" ? i.tone : ""}>
          <div className="spread">
            <strong className="small">{i.title}</strong>
            <span className="muted small num">{fmt.format(new Date(i.at))}</span>
          </div>
          {i.detail ? <div className="muted small">{i.detail}</div> : null}
        </li>
      ))}
    </ol>
  );
}

/** Focus-trapping modal sheet; Escape and the scrim close it. */
export function Sheet({
  title,
  onClose,
  children,
  role = "dialog",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  role?: "dialog" | "alertdialog";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && ref.current) {
        const focusable = ref.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div
        className={role === "alertdialog" ? "dialog" : "sheet"}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
      >
        <div className="spread" style={{ marginBottom: 12 }}>
          <h2 id={titleId}>{title}</h2>
          <IconButton label={t("close")} onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </IconButton>
        </div>
        {children}
      </div>
    </>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Sheet title={title} onClose={onCancel} role="alertdialog">
      <p style={{ marginBottom: 16 }}>{body}</p>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onCancel}>{t("cancel")}</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}

/**
 * Quantity stepper that honours MOQ, step and max: + from 0 jumps to the minimum, − below
 * the minimum removes the line, typed values snap to the nearest valid quantity.
 */
export function Stepper({
  value,
  onChange,
  moq,
  step,
  max,
  label,
  disabled,
}: {
  value: number;
  onChange: (qty: number) => void;
  moq: number;
  step: number;
  max?: number | undefined;
  label: string;
  disabled?: boolean | undefined;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const s = Math.max(1, step);
  const first = snapQty({ moq, step: s, maxQty: max }, 1);
  const inc = () =>
    onChange(value === 0 ? first : Math.min(value + s, max ?? Number.MAX_SAFE_INTEGER));
  const dec = () => onChange(value - s < Math.max(moq, first) ? 0 : value - s);
  const commit = () => {
    if (draft === null) return;
    const n = Math.floor(Number(draft));
    setDraft(null);
    if (!Number.isFinite(n) || n <= 0) onChange(0);
    else onChange(snapQty({ moq, step: s, maxQty: max }, n));
  };
  return (
    <div className={`stepper${value === 0 ? " is-empty" : ""}`}>
      <button
        type="button"
        onClick={dec}
        disabled={disabled || value === 0}
        aria-label={t("decrease", { item: label })}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <input
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label={t("quantity", { item: label })}
        value={draft ?? (value === 0 ? "" : String(value))}
        placeholder="0"
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <button
        type="button"
        onClick={inc}
        disabled={disabled || (max !== undefined && value >= max)}
        aria-label={t("increase", { item: label })}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

// ── Toasts (announced through an aria-live region) ──────────────────────────

interface ToastItem {
  id: number;
  text: string;
  tone: "info" | "bad";
}

const ToastContext = createContext<(text: string, tone?: "info" | "bad") => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const show = useCallback((text: string, tone: "info" | "bad" = "info") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={`toast ${i.tone === "bad" ? "bad" : ""}`}>
            {i.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  return useOnline() ? null : (
    <div className="offline-banner" role="status">
      {t("offline")}
    </div>
  );
}
