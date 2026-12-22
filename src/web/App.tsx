import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { Permission } from "../domain/permissions.ts";
import type { Clinic, ClinicSettings, StaffUser } from "../domain/types.ts";
import { createApi } from "./api.ts";
import { DemoBanner } from "./banner.tsx";
import type { Api } from "./api.ts";
import { BookPage, Landing, LoginPage, ManagePage } from "./pages/Public.tsx";
import { Shell } from "./pages/Shell.tsx";
import { SessionCtx } from "./session.tsx";
import type { Session } from "./session.tsx";
import { BrandMark, Icon, Loading, navigate, ToastProvider, useRoute } from "./ui.tsx";

type Theme = "light" | "dark" | "system";
const THEME_KEY = "clinicflow-theme";

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (typeof localStorage !== "undefined" && (localStorage.getItem(THEME_KEY) as Theme)) || "system");
  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
  }, [theme]);
  const toggle = () => {
    const dark = theme === "dark" || (theme === "system" && matchMedia?.("(prefers-color-scheme: dark)").matches);
    setTheme(dark ? "light" : "dark");
  };
  return [theme, toggle];
}

export function ThemeButton({ onToggle }: { onToggle: () => void }) {
  return (
    <button className="btn ghost sm" onClick={onToggle} aria-label="Switch light or dark theme" title="Switch theme">
      <Icon name="sun" />
    </button>
  );
}

export function App({ api: injected }: { api?: Api }) {
  const api = useMemo(() => injected ?? createApi(), [injected]);
  const route = useRoute();
  const [, toggleTheme] = useTheme();
  const [auth, setAuth] = useState<{ user: StaffUser; permissions: Permission[]; clinic: Clinic & ClinicSettings } | null | undefined>(undefined);

  const load = useCallback(async (user: StaffUser | null) => {
    if (!user) { setAuth(null); return; }
    try {
      const [me, clinic] = await Promise.all([api.call("me"), api.call("config")]);
      setAuth({ user: me.user, permissions: me.permissions, clinic });
    } catch {
      setAuth(null);
    }
  }, [api]);

  useEffect(() => { void api.restore().then(load); }, [api, load]);

  const session: Session | null = useMemo(() => auth ? {
    api, ...auth,
    can: (p) => auth.permissions.includes(p),
    refresh: async () => load(await api.restore()),
    signOut: async () => { await api.logout(); setAuth(null); navigate("/login"); },
  } : null, [api, auth, load]);

  let page: ReactNode;
  if (route.startsWith("/app")) {
    if (auth === undefined) page = <div className="auth-wrap"><Loading /></div>;
    else if (!session) page = <LoginPage api={api} onTheme={toggleTheme} onSignedIn={async (u) => { await load(u); }} redirected />;
    else page = <SessionCtx.Provider value={session}><Shell route={route} onTheme={toggleTheme} /></SessionCtx.Provider>;
  } else if (route === "/login") {
    page = <LoginPage api={api} onTheme={toggleTheme} onSignedIn={async (u) => { await load(u); navigate("/app"); }} />;
  } else if (route === "/book") page = <BookPage api={api} onTheme={toggleTheme} />;
  else if (route === "/manage") page = <ManagePage api={api} onTheme={toggleTheme} />;
  else page = <Landing api={api} onTheme={toggleTheme} signedIn={!!session} />;

  return (
    <ToastProvider>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      {/* In the staff app the banner sits inside the content column so the sidebar keeps the full height. */}
      {!(route.startsWith("/app") && session) && <DemoBanner api={api} />}
      {page}
    </ToastProvider>
  );
}

export function SiteHeader({ onTheme, current }: { onTheme: () => void; current?: string }) {
  const link = (href: string, label: string, cls?: string) => (
    <a href={`#${href}`} className={cls} aria-current={current === href ? "page" : undefined}>{label}</a>
  );
  return (
    <header className="site-top">
      <a className="brand" href="#/"><BrandMark /><div><strong>ClinicFlow</strong><small>Clinic management</small></div></a>
      <nav className="site-nav" aria-label="Site">
        {link("/book", "Book a visit", "hide-sm")}
        {link("/manage", "My booking", "hide-sm")}
        <ThemeButton onToggle={onTheme} />
        {link("/login", "Staff sign-in", "btn primary sm")}
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      ClinicFlow is an open-source portfolio project by <a href="https://medamine004.github.io/">Med Amine Labaoui</a>, built with AI assistance under his direction ·{" "}
      <a href="https://github.com/medamine004/clinicflow">Source code</a>
    </footer>
  );
}
