/** Admin app at /admin (lazy chunk). Desktop-first, usable at 375 px. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Banknote,
  Bell,
  BellOff,
  ClipboardList,
  Cog,
  History,
  ListChecks,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Package,
  PackageCheck,
  RefreshCw,
  Tags,
  Users,
  UserCog,
  X,
} from "lucide-react";
import { EmptyState, OfflineBanner, ToastProvider, useToast } from "../components/ui.tsx";
import { useLive } from "../lib/live.ts";
import { get, post } from "../lib/api.ts";
import { Link, Routes, useRouter } from "../lib/router.tsx";
import { AdminContext, type AdminMe } from "./lib.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { InboxPage } from "./pages/Inbox.tsx";
import { OrdersPage } from "./pages/Orders.tsx";
import { OrderDetailPage } from "./pages/OrderDetail.tsx";
import { NewOrderPage } from "./pages/NewOrder.tsx";
import { CollectionsPage } from "./pages/Collections.tsx";
import { CustomerDetailPage, CustomersPage } from "./pages/Customers.tsx";
import { CatalogPage } from "./pages/Catalog.tsx";
import { PriceListsPage } from "./pages/PriceLists.tsx";
import { SyncPage } from "./pages/Sync.tsx";
import { SetupClaimPage, SetupPage } from "./pages/Setup.tsx";
import { AccountPage } from "./pages/Account.tsx";
import { TallyImportPage } from "./pages/TallyImport.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { UsersPage } from "./pages/Users.tsx";
import { PickingPage } from "./pages/Picking.tsx";
import { AuditPage } from "./pages/Audit.tsx";
import { SimulatorPage } from "./pages/Simulator.tsx";
import "../styles/admin.css";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  perm: string;
  show?: (me: AdminMe) => boolean;
}

const NAV: NavItem[] = [
  { to: "/admin", label: "Inbox", icon: <LayoutDashboard size={18} />, perm: "dashboard.view" },
  {
    to: "/admin/orders",
    label: "Orders",
    icon: <ClipboardList size={18} />,
    perm: "dashboard.view",
  },
  {
    to: "/admin/collections",
    label: "Collections",
    icon: <Banknote size={18} />,
    perm: "receipts.view",
  },
  { to: "/admin/customers", label: "Customers", icon: <Users size={18} />, perm: "customers.view" },
  { to: "/admin/catalog", label: "Catalog", icon: <Package size={18} />, perm: "catalog.view" },
  { to: "/admin/prices", label: "Price lists", icon: <Tags size={18} />, perm: "prices.manage" },
  {
    to: "/admin/picking",
    label: "Picking",
    icon: <PackageCheck size={18} />,
    perm: "reports.picking",
  },
  {
    to: "/admin/sync",
    label: "Accounting sync",
    icon: <RefreshCw size={18} />,
    perm: "sync.view",
    show: (me) => me.accountingMode === "tally",
  },
  {
    to: "/admin/simulator",
    label: "WhatsApp simulator",
    icon: <MessageSquareText size={18} />,
    perm: "simulator.use",
    show: (me) => me.simulator,
  },
  {
    to: "/admin/setup",
    label: "Set up",
    icon: <ListChecks size={18} />,
    perm: "settings.manage",
    show: (me) => !me.setupComplete,
  },
  { to: "/admin/settings", label: "Settings", icon: <Cog size={18} />, perm: "settings.view" },
  { to: "/admin/users", label: "Users", icon: <UserCog size={18} />, perm: "users.manage" },
  { to: "/admin/audit", label: "Audit log", icon: <History size={18} />, perm: "audit.view" },
];

/** A short tone for new orders (Web Audio; nothing to download). */
function beep(): void {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ac = new Ctx();
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + 0.15);
    osc.onended = () => void ac.close();
  } catch {
    // No audio: the toast is enough.
  }
}

const SOUND_KEY = "ta.admin.sound";
function soundStored(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) === "1";
  } catch {
    return false;
  }
}

function Layout({
  me,
  children,
  onLogout,
}: {
  me: AdminMe;
  children: ReactNode;
  onLogout: () => void;
}) {
  const toast = useToast();
  const [sound, setSound] = useState(soundStored);
  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    try {
      window.localStorage.setItem(SOUND_KEY, next ? "1" : "0");
    } catch {
      // Not remembered in private windows; fine.
    }
    if (next) beep();
  };
  useLive("/api/admin/events", (msg) => {
    if ((msg.type === "order.placed" || msg.type === "receipt.pending") && msg.text) {
      toast(msg.text);
      if (sound && msg.type === "order.placed") beep();
    }
  });
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      menuBtn.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const items = NAV.filter((n) => me.permissions.includes(n.perm) && (!n.show || n.show(me)));
  const active = (to: string) =>
    to === "/admin" ? path === "/admin" || path === "/admin/" : path.startsWith(to);
  return (
    <div className="a-app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <OfflineBanner />
      <header className="a-topbar">
        <button
          ref={menuBtn}
          type="button"
          className="icon-btn a-menu-btn"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </button>
        <span className="logo" aria-hidden="true">
          {me.business.initials}
        </span>
        <strong className="grow a-brand">{me.business.name}</strong>
        {me.demo ? <span className="chip review">Demo</span> : null}
      </header>
      <nav className={`a-side${open ? " open" : ""}`} aria-label="Admin">
        <ul className="list">
          {items.map((n) => (
            <li key={n.to}>
              <Link to={n.to} className="a-nav" aria-current={active(n.to) ? "page" : undefined}>
                <span aria-hidden="true">{n.icon}</span>
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="a-user">
          <Link
            to="/admin/account"
            className="small a-me"
            aria-label={`My account: ${me.user.name}`}
          >
            <strong>{me.user.name}</strong>
            <div className="muted">{me.user.role} · My account</div>
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-pressed={sound}
            onClick={toggleSound}
            title="Play a sound when a new order arrives"
          >
            {sound ? (
              <Bell size={16} aria-hidden="true" />
            ) : (
              <BellOff size={16} aria-hidden="true" />
            )}{" "}
            {sound ? "Sound on" : "Sound off"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </button>
        </div>
      </nav>
      <main className="a-main" id="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export default function AdminApp() {
  const { navigate } = useRouter();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [state, setState] = useState<"loading" | "login" | "setup" | "ready">("loading");
  const load = useCallback(async () => {
    try {
      const r = await get<AdminMe | { user: null; needsSetup?: boolean }>("/api/admin/me");
      if (r.user === null) {
        // A fresh install: no accounts yet, so offer to create the owner.
        setState("needsSetup" in r && r.needsSetup ? "setup" : "login");
        return;
      }
      setMe(r as AdminMe);
      setState("ready");
    } catch {
      // Signed out (401) or the API is unreachable: either way, show the sign-in page.
      setState("login");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const logout = useCallback(async () => {
    await post("/api/admin/logout").catch(() => undefined);
    setMe(null);
    setState("login");
    navigate("/admin", { replace: true });
  }, [navigate]);

  if (state === "loading")
    return (
      <p className="muted" style={{ padding: 24 }}>
        Loading…
      </p>
    );
  if (state === "setup") {
    return (
      <ToastProvider>
        <SetupClaimPage
          onDone={() => {
            navigate("/admin/setup", { replace: true });
            void load();
          }}
        />
      </ToastProvider>
    );
  }
  if (state === "login" || !me) {
    return (
      <ToastProvider>
        <LoginPage onLoggedIn={() => void load()} />
      </ToastProvider>
    );
  }
  return (
    <AdminContext.Provider value={{ me, logout: () => void logout() }}>
      <ToastProvider>
        <Layout me={me} onLogout={() => void logout()}>
          <Routes
            routes={[
              { path: "/admin", render: () => <InboxPage /> },
              { path: "/admin/orders", render: () => <OrdersPage /> },
              { path: "/admin/orders/new", render: () => <NewOrderPage /> },
              { path: "/admin/orders/:id", render: (p) => <OrderDetailPage id={p.id!} /> },
              { path: "/admin/collections", render: () => <CollectionsPage /> },
              { path: "/admin/customers", render: () => <CustomersPage /> },
              { path: "/admin/customers/:id", render: (p) => <CustomerDetailPage id={p.id!} /> },
              { path: "/admin/catalog", render: () => <CatalogPage /> },
              { path: "/admin/prices", render: () => <PriceListsPage /> },
              { path: "/admin/picking", render: () => <PickingPage /> },
              { path: "/admin/sync", render: () => <SyncPage /> },
              { path: "/admin/import", render: () => <TallyImportPage /> },
              { path: "/admin/setup", render: () => <SetupPage /> },
              { path: "/admin/account", render: () => <AccountPage /> },
              { path: "/admin/settings", render: () => <SettingsPage /> },
              { path: "/admin/users", render: () => <UsersPage /> },
              { path: "/admin/audit", render: () => <AuditPage /> },
              { path: "/admin/simulator", render: () => <SimulatorPage /> },
            ]}
            fallback={
              <EmptyState title="This page doesn't exist">
                <Link className="btn" to="/admin">
                  Go to the inbox
                </Link>
              </EmptyState>
            }
          />
        </Layout>
      </ToastProvider>
    </AdminContext.Provider>
  );
}
