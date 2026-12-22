import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { DEMO_ACCOUNTS } from "../../data/demoClinicData.ts";
import type { StaffUser } from "../../domain/types.ts";
import type { Api, PublicClinic } from "../api.ts";
import { SiteFooter, SiteHeader } from "../App.tsx";
import { BookingFlow } from "../components/BookingFlow.tsx";
import { ManageBooking } from "../components/ManageBooking.tsx";
import { BrandMark, ErrorBox, Icon, Loading, messageOf, useAsync } from "../ui.tsx";
import type { IconName } from "../ui.tsx";

const FEATURES: [IconName, string, string][] = [
  ["calendar", "Online booking and scheduling", "Patients book free slots that respect working hours, notice periods and cancellation cut-offs. Staff book, move and close visits on a day planner."],
  ["users", "Patient records", "One record per patient with visit history, contact details and reminder consent. Repeat bookings link to the same record."],
  ["lock", "Roles and privacy", "Administrators, reception and practitioners see different things. Clinical notes are visible to practitioners only, and every record opening is logged."],
  ["receipt", "Billing", "Invoices from completed visits, numbered without gaps, marked paid or voided with a reason. One active invoice per visit, enforced by the database."],
  ["bell", "Reminders", "Reminders are prepared for consenting patients before each visit. No SMS or e-mail provider is bundled: unsent reminders are labelled as such."],
  ["chart", "Reports and audit log", "Attendance, revenue and practitioner utilisation over any period, and an append-only log of who did what."],
];

export function Landing({ api, onTheme, signedIn }: { api: Api; onTheme: () => void; signedIn: boolean }) {
  return (
    <>
      <SiteHeader onTheme={onTheme} />
      <main id="main" tabIndex={-1} className="site-main">
        <section className="hero">
          <div>
            <span className="eyebrow">Open-source clinic management</span>
            <h1>Run a small clinic’s day without the paper chase.</h1>
            <p className="lede">
              ClinicFlow covers online booking, the staff schedule, patient records with private clinical notes, billing,
              reminders, reports and an audit log, with role-based access for administrators, reception and practitioners.
            </p>
            <div className="actions start">
              <a className="btn primary" href={signedIn ? "#/app" : "#/login"}>{signedIn ? "Open the staff app" : "Try the staff demo"}</a>
              <a className="btn" href="#/book">Book as a patient</a>
            </div>
            {api.mode === "demo" && <p className="muted small" style={{ marginTop: "0.9rem" }}>The demo runs entirely in your browser with a fictional clinic. Sign-in details are on the next page.</p>}
          </div>
          <div className="hero-shot">
            <img src="./screenshots/dashboard.jpg" alt="ClinicFlow dashboard with today's appointments, weekly outcomes chart and key figures" width={1280} height={800} />
          </div>
        </section>

        <h2 className="section-title">What it does</h2>
        <div className="features">
          {FEATURES.map(([icon, title, text]) => (
            <div key={title} className="card feature"><Icon name={icon} /><h3>{title}</h3><p>{text}</p></div>
          ))}
        </div>

        <h2 className="section-title">How it is built, and what it is not</h2>
        <div className="honest">
          <div className="card">
            <h3>Engineering</h3>
            <ul>
              <li>React and TypeScript front end; Node.js REST API with SQLite and versioned migrations.</li>
              <li>Roles enforced in one service layer shared by the API and this demo.</li>
              <li>Input validation with zod; scrypt password hashing; hashed session tokens; rate limits.</li>
              <li>Unit, integration (real HTTP + SQLite) and browser end-to-end tests with accessibility checks.</li>
            </ul>
          </div>
          <div className="card">
            <h3>Limits, stated plainly</h3>
            <ul>
              <li>A portfolio project: no real clinic uses it, and the demo data is invented.</li>
              <li>No SMS or e-mail provider is configured, so no reminder is actually sent.</li>
              <li>Not certified for any health-data regulation; a real deployment would need a compliance review.</li>
              <li>Code written by an AI assistant under the direction and review of Med Amine Labaoui.</li>
            </ul>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

function usePublicClinic(api: Api) {
  return useAsync<PublicClinic>(() => api.clinic(), [api]);
}

export function BookPage({ api, onTheme }: { api: Api; onTheme: () => void }) {
  const clinic = usePublicClinic(api);
  return (
    <>
      <SiteHeader onTheme={onTheme} current="/book" />
      <main id="main" tabIndex={-1} className="site-main narrow">
        <div className="page-head"><div><h1>Book a visit</h1><p>{clinic.data?.name ?? "Loading…"} · {clinic.data?.timezoneLabel}</p></div></div>
        {clinic.error && <ErrorBox message={clinic.error} onRetry={clinic.reload} />}
        {clinic.data ? <BookingFlow api={api} clinic={clinic.data} /> : !clinic.error && <Loading />}
      </main>
      <SiteFooter />
    </>
  );
}

export function ManagePage({ api, onTheme }: { api: Api; onTheme: () => void }) {
  const clinic = usePublicClinic(api);
  return (
    <>
      <SiteHeader onTheme={onTheme} current="/manage" />
      <main id="main" tabIndex={-1} className="site-main narrow">
        <div className="page-head"><div><h1>My booking</h1><p>Find or cancel an appointment with your booking reference and code.</p></div></div>
        {clinic.error && <ErrorBox message={clinic.error} onRetry={clinic.reload} />}
        {clinic.data ? <ManageBooking api={api} clinic={clinic.data} /> : !clinic.error && <Loading />}
      </main>
      <SiteFooter />
    </>
  );
}

export function LoginPage({ api, onTheme, onSignedIn, redirected }: {
  api: Api; onTheme: () => void; onSignedIn: (u: StaffUser) => Promise<void>; redirected?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const u = await api.login(email, password);
      await onSignedIn(u);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SiteHeader onTheme={onTheme} current="/login" />
      <main id="main" tabIndex={-1} className="auth-wrap">
        <div className="auth">
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <span className="brand"><BrandMark /></span>
            <div><h1 ref={heading} tabIndex={-1}>Staff sign-in</h1>{redirected && <p className="muted">Sign in to open this page.</p>}</div>
          </div>
          <form className="card" onSubmit={submit} noValidate>
            <div className="field"><label htmlFor="login-email">E-mail</label><input id="login-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            <div className="field"><label htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
            <div aria-live="assertive">{error && <p className="error">{error}</p>}</div>
            <button className="primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          </form>
          {api.mode === "demo" && (
            <section className="card" aria-labelledby="demo-acc">
              <h2 id="demo-acc" style={{ fontSize: "1rem", marginBottom: "0.3rem" }}>Demo accounts</h2>
              <p className="muted small" style={{ marginBottom: "0.75rem" }}>Each role sees a different app. These passwords only work in this browser demo.</p>
              <div className="accounts">
                {DEMO_ACCOUNTS.map((a) => (
                  <div key={a.email} className="account">
                    <div><strong>{a.label}</strong><small>{a.email}</small></div>
                    <button className="btn sm" type="button" onClick={() => { setEmail(a.email); setPassword(a.password); }} aria-label={`Fill in the ${a.label} account`}>Use</button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </>
  );
}
