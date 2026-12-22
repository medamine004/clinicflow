import { useEffect, useMemo, useState } from "react";
import { createApi, DemoApi } from "./api.ts";
import type { Api, PublicClinic } from "./api.ts";
import { BookingFlow } from "./components/BookingFlow.tsx";
import { ManageBooking } from "./components/ManageBooking.tsx";
import { StaffPanel } from "./components/StaffPanel.tsx";

type Tab = "book" | "manage" | "staff";

export function App({ api: injected }: { api?: Api }) {
  const api = useMemo(() => injected ?? createApi(), [injected]);
  const [clinic, setClinic] = useState<PublicClinic | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("book");

  useEffect(() => {
    api.clinic().then(setClinic).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the clinic."));
  }, [api]);

  return (
    <>
      {api.mode === "demo" && (
        <div className="demo-banner" role="note">
          <strong>Demo mode.</strong> Fictional clinic and patients. Everything you do stays in this browser.
          <button className="link" onClick={() => { DemoApi.reset(); location.reload(); }}>Reset demo data</button>
        </div>
      )}
      <header className="top">
        <div className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" /><path d="M13 7h6v6h6v6h-6v6h-6v-6H7v-6h6z" /></svg>
          <div><strong>ClinicFlow</strong><small>{clinic?.name ?? "Loading…"}</small></div>
        </div>
        <nav aria-label="Sections">
          {([["book", "Book"], ["manage", "My booking"], ["staff", "Staff"]] as [Tab, string][]).map(([t, label]) => (
            <button key={t} className={tab === t ? "tab on" : "tab"} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}>{label}</button>
          ))}
        </nav>
      </header>
      <main>
        {error && <p className="error panel">{error}</p>}
        {clinic && tab === "book" && <BookingFlow api={api} clinic={clinic} />}
        {clinic && tab === "manage" && <ManageBooking api={api} clinic={clinic} />}
        {clinic && tab === "staff" && <StaffPanel api={api} clinic={clinic} />}
      </main>
      <footer className="foot">
        ClinicFlow is an open-source portfolio project by <a href="https://medamine004.github.io/">Med Amine Labaoui</a> ·{" "}
        <a href="https://github.com/medamine004/clinicflow">Source code</a>
      </footer>
    </>
  );
}
