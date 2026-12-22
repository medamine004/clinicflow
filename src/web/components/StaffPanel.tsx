import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { DayStats } from "../../domain/scheduling.ts";
import { addDays } from "../../domain/time.ts";
import type { StaffUser } from "../../domain/types.ts";
import type { PublicAppointment } from "../../data/service.ts";
import { DEMO_STAFF } from "../../domain/seed.ts";
import type { Api, PublicClinic } from "../api.ts";
import { longDate, timeRange } from "../format.ts";

export function StaffPanel({ api, clinic }: { api: Api; clinic: PublicClinic }) {
  const [user, setUser] = useState<StaffUser | null>(null);
  return user
    ? <Agenda api={api} clinic={clinic} user={user} onLogout={() => { void api.logout(); setUser(null); }} />
    : <Login api={api} onLogin={setUser} />;
}

function Login({ api, onLogin }: { api: Api; onLogin: (u: StaffUser) => void }) {
  const [email, setEmail] = useState(api.mode === "demo" ? DEMO_STAFF.email : "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    try { onLogin(await api.login(email, password)); } catch (err) { setError(err instanceof Error ? err.message : "Sign-in failed."); } finally { setBusy(false); }
  }

  return (
    <section className="panel narrow" aria-labelledby="login-h">
      <h2 id="login-h">Staff sign-in</h2>
      {api.mode === "demo" && (
        <p className="note">
          Demo account: <code>{DEMO_STAFF.email}</code> / <code>{DEMO_STAFF.password}</code>.
          In demo mode sign-in is checked in your browser; the REST API uses scrypt-hashed passwords and expiring tokens.
        </p>
      )}
      <form onSubmit={submit} noValidate>
        <label className="field">E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
        <label className="field">Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <div aria-live="assertive">{error && <p className="error">{error}</p>}</div>
        <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </section>
  );
}

function Agenda({ api, clinic, user, onLogout }: { api: Api; clinic: PublicClinic; user: StaffUser; onLogout: () => void }) {
  const today = api.today();
  const [date, setDate] = useState(today);
  const [data, setData] = useState<{ appointments: PublicAppointment[]; stats: DayStats } | null>(null);
  const [error, setError] = useState("");

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    api.agenda(date)
      .then((d) => { if (live) { setData(d); setError(""); } })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : "Could not load the agenda."); });
    return () => { live = false; };
  }, [api, date, version]);

  async function change(id: string, status: "cancelled" | "completed" | "no_show") {
    setError("");
    try { await api.setStatus(id, status); load(); } catch (e) { setError(e instanceof Error ? e.message : "Update failed."); }
  }

  const svc = (id: string) => clinic.services.find((s) => s.id === id)?.name ?? id;
  const s = data?.stats;

  return (
    <section className="panel wide" aria-labelledby="agenda-h">
      <div className="agenda-head">
        <h2 id="agenda-h">Agenda · {longDate(date)}</h2>
        <div className="row tight">
          <button className="ghost" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">←</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Agenda date" />
          <button className="ghost" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">→</button>
          <button className="ghost" onClick={() => setDate(today)}>Today</button>
          <span className="muted">{user.name}</span>
          <button className="ghost" onClick={onLogout}>Sign out</button>
        </div>
      </div>

      {s && (
        <div className="stats">
          <div><strong>{s.booked}</strong><span>booked</span></div>
          <div><strong>{s.completed}</strong><span>completed</span></div>
          <div><strong>{s.noShow}</strong><span>no-show</span></div>
          <div><strong>{s.cancelled}</strong><span>cancelled</span></div>
          <div><strong>{Math.round(s.utilisation * 100)}%</strong><span>of working time booked</span></div>
        </div>
      )}
      <div aria-live="polite">{error && <p className="error">{error}</p>}</div>

      <div className="columns">
        {clinic.practitioners.map((p) => {
          const list = data?.appointments.filter((a) => a.practitionerId === p.id) ?? [];
          return (
            <div key={p.id} className="column">
              <h3>{p.name}<small>{p.title}</small></h3>
              {list.length === 0 && <p className="muted">No appointments.</p>}
              <ul>
                {list.map((a) => (
                  <li key={a.id} className={`appt ${a.status}`}>
                    <div className="appt-top">
                      <strong>{timeRange(a.startMin, a.endMin)}</strong>
                      <span className={`badge ${a.status}`}>{a.status.replace("_", "-")}</span>
                    </div>
                    <div>{a.patientName}</div>
                    <small>{svc(a.serviceId)} · {a.patientPhone || a.patientEmail}</small>
                    {a.note && <small className="note-line">“{a.note}”</small>}
                    {a.status === "booked" && (
                      <div className="appt-actions">
                        <button onClick={() => void change(a.id, "completed")}>Done</button>
                        <button onClick={() => void change(a.id, "no_show")}>No-show</button>
                        <button className="danger-text" onClick={() => void change(a.id, "cancelled")}>Cancel</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
