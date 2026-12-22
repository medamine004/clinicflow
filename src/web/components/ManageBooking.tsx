import { useState } from "react";
import type { FormEvent } from "react";
import type { PublicAppointment } from "../../data/service.ts";
import type { Api, PublicClinic } from "../api.ts";
import { longDate, timeRange } from "../format.ts";

export function ManageBooking({ api, clinic }: { api: Api; clinic: PublicClinic }) {
  const [id, setId] = useState("");
  const [code, setCode] = useState("");
  const [appt, setAppt] = useState<PublicAppointment | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function act(fn: () => Promise<PublicAppointment>) {
    setError(""); setBusy(true);
    try { setAppt(await fn()); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
  }

  const find = (e: FormEvent) => { e.preventDefault(); void act(() => api.lookup(id, code)); };
  const service = appt && clinic.services.find((s) => s.id === appt.serviceId);
  const prac = appt && clinic.practitioners.find((p) => p.id === appt.practitionerId);

  return (
    <section className="panel" aria-labelledby="manage-h">
      <h2 id="manage-h">My booking</h2>
      <form onSubmit={find} className="row">
        <label className="field">Booking reference<input value={id} onChange={(e) => setId(e.target.value)} required /></label>
        <label className="field">Cancellation code<input value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="off" /></label>
        <button className="primary" disabled={busy || !id || !code}>Find booking</button>
      </form>
      <div aria-live="polite">
        {error && <p className="error">{error}</p>}
        {appt && (
          <div className="receipt">
            <p><strong>{service?.name}</strong> with {prac?.name}</p>
            <p>{longDate(appt.date)}, {timeRange(appt.startMin, appt.endMin)}</p>
            <p>Status: <span className={`badge ${appt.status}`}>{appt.status.replace("_", "-")}</span></p>
            {appt.status === "booked" && (
              <button className="danger" disabled={busy} onClick={() => void act(() => api.cancel(id, code))}>Cancel this appointment</button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
