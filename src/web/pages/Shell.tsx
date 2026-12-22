import { useEffect, useRef, useState } from "react";
import type { Permission } from "../../domain/permissions.ts";
import { ROLE_LABEL } from "../../domain/permissions.ts";
import { DemoBanner } from "../banner.tsx";
import { useSession } from "../session.tsx";
import { BrandMark, Empty, Icon, initials } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { AuditPage } from "./Audit.tsx";
import { BillingPage } from "./Billing.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { PatientPage, PatientsPage } from "./Patients.tsx";
import { ProfilePage } from "./Profile.tsx";
import { RemindersPage } from "./Reminders.tsx";
import { ReportsPage } from "./Reports.tsx";
import { SchedulePage } from "./Schedule.tsx";
import { SettingsPage } from "./Settings.tsx";

const NAV: { path: string; label: string; icon: IconName; perm: Permission; group: "Clinic" | "Admin" }[] = [
  { path: "/app", label: "Dashboard", icon: "home", perm: "agenda.read", group: "Clinic" },
  { path: "/app/schedule", label: "Schedule", icon: "calendar", perm: "agenda.read", group: "Clinic" },
  { path: "/app/patients", label: "Patients", icon: "users", perm: "patients.read", group: "Clinic" },
  { path: "/app/billing", label: "Billing", icon: "receipt", perm: "billing.manage", group: "Clinic" },
  { path: "/app/reminders", label: "Reminders", icon: "bell", perm: "reminders.manage", group: "Clinic" },
  { path: "/app/reports", label: "Reports", icon: "chart", perm: "reports.read", group: "Admin" },
  { path: "/app/audit", label: "Audit log", icon: "shield", perm: "audit.read", group: "Admin" },
  { path: "/app/settings", label: "Settings", icon: "settings", perm: "settings.manage", group: "Admin" },
];

export function Shell({ route, onTheme }: { route: string; onTheme: () => void }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const path = route.split("?")[0]!.replace(/\/$/, "") || "/app";

  // New page: close the mobile menu and move focus to the content for screen readers.
  useEffect(() => { main.current?.focus({ preventScroll: true }); window.scrollTo?.(0, 0); }, [path]);

  const items = NAV.filter((n) => s.can(n.perm));
  const active = (p: string) => (p === "/app" ? path === "/app" : path.startsWith(p));
  const current = NAV.find((n) => active(n.path));

  let page;
  const m = /^\/app\/patients\/([\w-]+)$/.exec(path);
  if (path === "/app") page = <Dashboard />;
  else if (m) page = <PatientPage id={m[1]!} />;
  else if (path === "/app/profile") page = <ProfilePage />;
  else if (current && !s.can(current.perm)) page = <Empty icon="lock" title="Not available for your role">Ask an administrator if you need access.</Empty>;
  else if (path === "/app/schedule") page = <SchedulePage />;
  else if (path === "/app/patients") page = <PatientsPage />;
  else if (path === "/app/billing") page = <BillingPage />;
  else if (path === "/app/reminders") page = <RemindersPage />;
  else if (path === "/app/reports") page = <ReportsPage />;
  else if (path === "/app/audit") page = <AuditPage />;
  else if (path === "/app/settings") page = <SettingsPage />;
  else page = <Empty icon="file" title="Page not found"><a href="#/app">Back to the dashboard</a></Empty>;

  const group = (g: "Clinic" | "Admin") => {
    const list = items.filter((n) => n.group === g);
    if (!list.length) return null;
    return (
      <>
        <div className="nav-label">{g}</div>
        {list.map((n) => (
          <a key={n.path} href={`#${n.path}`} aria-current={active(n.path) ? "page" : undefined}><Icon name={n.icon} />{n.label}</a>
        ))}
      </>
    );
  };

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      <aside className="sidebar" aria-label="Sidebar">
        <a className="brand" href="#/app"><BrandMark /><div><strong>ClinicFlow</strong><small>{s.clinic.name}</small></div></a>
        <nav className="nav" aria-label="Main navigation" onClick={() => setOpen(false)}>{group("Clinic")}{group("Admin")}</nav>
        <div className="sidebar-foot">
          <a className="me" href="#/app/profile" onClick={() => setOpen(false)} aria-current={path === "/app/profile" ? "page" : undefined}>
            <span className="avatar" aria-hidden="true">{initials(s.user.name)}</span>
            <span><strong>{s.user.name}</strong><small>{ROLE_LABEL[s.user.role]}</small></span>
          </a>
          <div className="actions start">
            <button className="btn ghost sm" onClick={onTheme}><Icon name="moon" />Theme</button>
            <button className="btn ghost sm" onClick={() => void s.signOut()}><Icon name="logout" />Sign out</button>
          </div>
        </div>
      </aside>
      {open && <button className="scrim" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <div style={{ minWidth: 0 }}>
        <DemoBanner api={s.api} />
        <div className="topbar">
          <button className="btn ghost sm" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}><Icon name="menu" /></button>
          <a className="brand" href="#/app"><BrandMark /><strong>ClinicFlow</strong></a>
          <span className="avatar" aria-label={s.user.name}>{initials(s.user.name)}</span>
        </div>
        <main id="main" ref={main} tabIndex={-1} className="content" style={{ outline: "none" }}>{page}</main>
      </div>
    </div>
  );
}
