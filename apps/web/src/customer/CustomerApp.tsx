import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Languages, MessageCircle, Package, ReceiptText, ShoppingBasket } from "lucide-react";
import { OfflineBanner, Skeleton, ToastProvider } from "../components/ui.tsx";
import { getLanguage, setLanguage, t, type Lang } from "../i18n/en.ts";
import { ApiError, get, patch } from "../lib/api.ts";
import { Link, Routes, useRouter } from "../lib/router.tsx";
import { AccountPage } from "./Account.tsx";
import { LinkExchange } from "./LinkExchange.tsx";
import { OrderDetail, OrdersPage } from "./Orders.tsx";
import { Problem } from "./Problem.tsx";
import { ShopPage } from "./Shop.tsx";
import type { Me } from "./types.ts";
import "../styles/customer.css";

interface Session {
  me: Me;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside CustomerApp");
  return s;
}

function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const { path } = useRouter();
  const [lang, setLang] = useState<Lang>(getLanguage());
  const switchLanguage = () => {
    const next: Lang = getLanguage() === "hi" ? "en" : "hi";
    setLanguage(next);
    setLang(next); // re-render with the new strings
    void patch("/api/c/me", { language: next }).catch(() => undefined);
  };
  const tab = (to: string, label: string, icon: ReactNode) => (
    <Link to={to} className="tab" aria-current={path.startsWith(to) ? "page" : undefined}>
      {icon}
      <span>{label}</span>
    </Link>
  );
  return (
    <div className="c-app">
      <OfflineBanner />
      <header className="c-header">
        <div className="row">
          <span className="logo" aria-hidden="true">
            {me.business.initials}
          </span>
          <div className="grow">
            <div className="c-business">{me.business.name}</div>
            <div className="muted small">{me.customer.displayName}</div>
          </div>
          <button
            type="button"
            className="btn btn-sm lang-btn"
            onClick={switchLanguage}
            aria-label={t("switchLanguageLabel")}
            lang={getLanguage() === "hi" ? "en" : "hi"}
          >
            <Languages size={16} aria-hidden="true" /> {t("switchLanguage")}
          </button>
          {me.business.whatsappUrl ? (
            <a
              className="icon-btn"
              href={me.business.whatsappUrl}
              aria-label={t("backToWhatsApp")}
              title={t("backToWhatsApp")}
            >
              <MessageCircle size={20} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </header>
      <nav className="c-tabs" aria-label="Main">
        {tab("/shop", t("navShop"), <ShoppingBasket size={20} aria-hidden="true" />)}
        {tab("/orders", t("navOrders"), <Package size={20} aria-hidden="true" />)}
        {tab("/account", t("navAccount"), <ReceiptText size={20} aria-hidden="true" />)}
      </nav>
      {/* Keyed by language so the page re-renders its strings after a switch. */}
      <main className="c-main" key={lang}>
        {children}
      </main>
    </div>
  );
}

function Loading() {
  return (
    <div className="c-app" aria-busy="true">
      <header className="c-header">
        <Skeleton height={40} />
      </header>
      <main className="c-main stack">
        <span className="sr-only">{t("appLoading")}</span>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={64} />
        ))}
      </main>
    </div>
  );
}

export function CustomerApp() {
  const { path, navigate } = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [anonymous, setAnonymous] = useState<{ whatsappUrl: string | null } | null>(null);
  const exchanging = path.startsWith("/o/");

  const refresh = useCallback(async () => {
    try {
      const r = await get<Me | { customer: null; whatsappUrl: string | null }>("/api/c/me");
      if (r.customer === null) {
        setAnonymous({ whatsappUrl: (r as { whatsappUrl: string | null }).whatsappUrl });
        setMe(null);
      } else {
        setLanguage((r as Me).customer.language === "hi" ? "hi" : "en");
        setMe(r as Me);
        setAnonymous(null);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e)));
    }
  }, []);

  useEffect(() => {
    if (!exchanging) void refresh();
  }, [exchanging, refresh]);

  useEffect(() => {
    if (me && (path === "/" || path === "")) navigate("/shop", { replace: true });
  }, [me, path, navigate]);

  if (exchanging) {
    return (
      <ToastProvider>
        <LinkExchange
          token={path.slice(3)}
          onDone={async (next) => {
            await refresh();
            navigate(next, { replace: true });
          }}
        />
      </ToastProvider>
    );
  }
  if (anonymous) {
    const home = path === "/" || path === "";
    return (
      <Problem
        title={home ? t("welcomeTitle") : t("sessionEndedTitle")}
        body={home ? t("welcomeBody") : t("sessionEndedBody")}
        whatsappUrl={anonymous.whatsappUrl}
      />
    );
  }
  if (error) {
    return (
      <Problem title={t("linkProblemTitle")} body={error.message} onRetry={() => void refresh()} />
    );
  }
  if (!me) return <Loading />;
  return (
    <SessionContext.Provider value={{ me, refresh }}>
      <ToastProvider>
        <Shell me={me}>
          <Routes
            routes={[
              { path: "/shop", render: () => <ShopPage /> },
              { path: "/cart", render: () => <ShopPage reviewOpen /> },
              { path: "/orders", render: () => <OrdersPage /> },
              { path: "/orders/:id", render: (p) => <OrderDetail id={p.id!} /> },
              { path: "/account", render: () => <AccountPage /> },
            ]}
            fallback={<ShopPage />}
          />
        </Shell>
      </ToastProvider>
    </SessionContext.Provider>
  );
}
