import { lazy, Suspense } from "react";
import { CustomerApp } from "./customer/CustomerApp.tsx";
import { RouterProvider, useRouter } from "./lib/router.tsx";
import { t } from "./i18n/en.ts";

/** The admin is a separate lazy chunk so the customer bundle stays small. */
const AdminApp = lazy(() => import("./admin/AdminApp.tsx"));

function Root() {
  const { path } = useRouter();
  if (path === "/admin" || path.startsWith("/admin/")) {
    return (
      <Suspense
        fallback={
          <p className="muted" style={{ padding: 24 }}>
            {t("appLoading")}
          </p>
        }
      >
        <AdminApp />
      </Suspense>
    );
  }
  return <CustomerApp />;
}

export function App() {
  return (
    <RouterProvider>
      <Root />
    </RouterProvider>
  );
}
