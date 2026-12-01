import { LinkIcon, MessageCircle } from "lucide-react";
import { t } from "../i18n/en.ts";

/** Friendly dead-end replacement: always offers a way forward. */
export function Problem({
  title,
  body,
  whatsappUrl,
  onRetry,
}: {
  title: string;
  body: string;
  whatsappUrl?: string | null | undefined;
  onRetry?: () => void;
}) {
  return (
    <main className="c-problem">
      <div className="card stack" style={{ alignItems: "center", textAlign: "center" }}>
        <LinkIcon size={36} aria-hidden="true" className="muted" />
        <h1>{title}</h1>
        <p className="muted">{body}</p>
        {whatsappUrl ? (
          <a className="btn btn-primary btn-block" href={whatsappUrl}>
            <MessageCircle size={20} aria-hidden="true" />
            {t("getNewLink")}
          </a>
        ) : null}
        {onRetry ? (
          <button type="button" className="btn btn-block" onClick={onRetry}>
            {t("retry")}
          </button>
        ) : null}
      </div>
    </main>
  );
}
