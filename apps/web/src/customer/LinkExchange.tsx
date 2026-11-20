/**
 * /o/:token — the page's script (not the GET) exchanges the token for a session, so
 * WhatsApp's link-preview crawler never consumes it (ADR 0009).
 */
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/en.ts";
import { ApiError, post, store } from "../lib/api.ts";
import { Problem } from "./Problem.tsx";
import type { CartLine } from "./types.ts";

export const DRAFT_KEY = "ta.draft";

export function LinkExchange({
  token,
  onDone,
}: {
  token: string;
  onDone: (next: string) => void | Promise<void>;
}) {
  const [error, setError] = useState<ApiError | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const next = new URLSearchParams(window.location.search).get("next");
    const safeNext =
      next && /^\/(shop|cart|orders|account)(\/[\w-]*)?$/.test(next) ? next : "/shop";
    post<{ ok: true; draft: CartLine[] | null }>("/api/c/session", { token })
      .then(async (r) => {
        if (r.draft?.length) store.set(DRAFT_KEY, r.draft);
        await onDone(r.draft?.length ? "/cart" : safeNext);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e))),
      );
  }, [token, onDone]);
  if (error) {
    return (
      <Problem
        title={t("linkProblemTitle")}
        body={error.code === "OFFLINE" ? error.message : `${error.message} ${t("linkProblemBody")}`}
        whatsappUrl={error.details.whatsappUrl as string | null | undefined}
      />
    );
  }
  return (
    <main className="c-problem" aria-busy="true">
      <p className="muted">{t("opening")}</p>
    </main>
  );
}
