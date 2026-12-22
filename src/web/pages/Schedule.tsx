import { useState } from "react";
import type { FormEvent } from "react";
import type { PublicAppointment } from "../../data/service.ts";
import { addDays, weekdayOf } from "../../domain/time.ts";
import type { Practitioner, Slot } from "../../domain/types.ts";
import { formatTime, longDate, STATUS_LABEL, timeRange } from "../format.ts";
import { practitionerName, serviceName, useSession } from "../session.tsx";
import { Empty, ErrorBox, Field, Icon, Load, Loading, Modal, navigate, useAction, useAsync } from "../ui.tsx";

const HOUR_PX = 64;

export function SchedulePage() {
  const s = useSession();
  const today = s.api.today();
  const [date, setDate] = useState(today);
  const [selected, setSelected] = useState<PublicAppointment | null>(null);
  const [creating, setCreating] = useState(() => location.hash.includes("new=1"));
  const [version, setVersion] = useState(0);
  const state = useAsync(() => s.api.call("schedule", { from: date, days: 1 }), [s.api, date, version]);
  const refresh = () => setVersion((v) => v + 1);

  const own = s.user.role === "practitioner" ? s.user.practitionerId : undefined;
  const columns = s.clinic.practitioners.filter((p) => (own ? p.id === own : p.active !== false));
  const wd = weekdayOf(date);
  const blocks = columns.flatMap((p) => p.hours.filter((h) => h.weekday === wd));
  const startH = Math.min(8, ...blocks.map((b) => Math.floor(b.startMin / 60)));
  const endH = Math.max(18, ...blocks.map((b) => Math.ceil(b.endMin / 60)));
  const top = (min: number) => ((min - startH * 60) / 60) * HOUR_PX;

  const closeNew = () => {
    setCreating(false);
    if (location.hash.includes("new=1")) navigate("/app/schedule");
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Schedule</h1><p>{longDate(date)}{date === today ? " · today" : ""}</p></div>
        <div className="toolbar">
          <div className="segmented" role="group" aria-label="Change day">
            <button onClick={() => setDate(addDays(date, -1))} aria-label="Previous day"><Icon name="left" /></button>
            <button onClick={() => setDate(today)} aria-pressed={date === today}>Today</button>
            <button onClick={() => setDate(addDays(date, 1))} aria-label="Next day"><Icon name="right" /></button>
          </div>
          <label className="sr-only" htmlFor="sched-date">Date</label>
          <input id="sched-date" className="input" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          {s.can("appointments.manage") && <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />New appointment</button>}
        </div>
      </div>

      <Load state={state} rows={8}>
        {(d) => {
          const visible = d.appointments;
          return (
            <>
              <p className="muted small" aria-live="polite">
                {visible.filter((a) => a.status !== "cancelled").length} appointments · {visible.filter((a) => a.status === "booked").length} still booked
              </p>
              {/* Planner for sighted users; the list below carries the same data for screen readers and small screens. */}
              <div className="sched" style={{ ["--cols" as string]: columns.length, ["--hours" as string]: endH - startH }} aria-hidden="true">
                <div className="sched-head" />
                {columns.map((p) => <div key={p.id} className="sched-head">{p.name}<small>{p.title}</small></div>)}
                <div className="sched-times">
                  {Array.from({ length: endH - startH + 1 }, (_, i) => <span key={i} style={{ top: i * HOUR_PX }}>{formatTime((startH + i) * 60)}</span>)}
                </div>
                {columns.map((p) => (
                  <div key={p.id} className="sched-col">
                    {offBlocks(p, wd, startH, endH).map(([a, b]) => <div key={a} className="sched-off" style={{ top: top(a), height: top(b) - top(a) }} />)}
                    {date === today && <div className="sched-now" style={{ top: top(s.api.minuteNow()) }} />}
                    {visible.filter((a) => a.practitionerId === p.id).map((a) => {
                      const h = Math.max(18, top(a.endMin) - top(a.startMin) - 2);
                      const short = h < 40;
                      return (
                        <button key={a.id} tabIndex={-1} className={`appt ${a.status}${short ? " short" : ""}`} style={{ top: top(a.startMin) + 1, height: h }} onClick={() => setSelected(a)} title={`${a.patientName}, ${timeRange(a.startMin, a.endMin)}`}>
                          <strong>{short && <span className="t">{formatTime(a.startMin)}</span>}{a.patientName}</strong>
                          {!short && <span>{timeRange(a.startMin, a.endMin)} · {serviceName(s.clinic, a.serviceId)}</span>}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <section className="card" aria-labelledby="sched-list-h">
                <div className="card-head"><h2 id="sched-list-h">Appointments as a list</h2></div>
                {visible.length === 0 ? <Empty icon="calendar" title="No appointments on this day" /> : (
                  <ul className="list">
                    {visible.map((a) => (
                      <li key={a.id}>
                        <span className="time">{formatTime(a.startMin)}</span>
                        <span className="who"><strong>{a.patientName}</strong><small>{serviceName(s.clinic, a.serviceId)} · {practitionerName(s.clinic, a.practitionerId)}</small></span>
                        <span className={`badge ${a.status}`}>{STATUS_LABEL[a.status]}</span>
                        <button className="btn sm" onClick={() => setSelected(a)} aria-label={`Open appointment of ${a.patientName} at ${formatTime(a.startMin)}`}>Open</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          );
        }}
      </Load>

      <Modal title="Appointment" open={!!selected} onClose={() => setSelected(null)}>
        {selected && <AppointmentDetail appt={selected} onChanged={(a) => { setSelected(a); refresh(); }} />}
      </Modal>
      <Modal title="New appointment" open={creating} onClose={closeNew}>
        {creating && <NewAppointment initialDate={date} onDone={(a) => { closeNew(); setDate(a.date); refresh(); }} />}
      </Modal>
    </>
  );
}

/** Minute ranges outside a practitioner's working hours, for shading. */
function offBlocks(p: Practitioner, wd: number, startH: number, endH: number): [number, number][] {
  const work = p.hours.filter((h) => h.weekday === wd).sort((a, b) => a.startMin - b.startMin);
  const out: [number, number][] = [];
  let cursor = startH * 60;
  for (const w of work) {
    if (w.startMin > cursor) out.push([cursor, w.startMin]);
    cursor = Math.max(cursor, w.endMin);
  }
  if (cursor < endH * 60) out.push([cursor, endH * 60]);
  return out;
}

function AppointmentDetail({ appt, onChanged }: { appt: PublicAppointment; onChanged: (a: PublicAppointment) => void }) {
  const s = useSession();
  const act = useAction();
  const [moving, setMoving] = useState(false);
  const started = appt.date < s.api.today() || (appt.date === s.api.today() && appt.startMin <= s.api.minuteNow());
  const setStatus = (status: "completed" | "no_show" | "cancelled", msg: string) =>
    act.run(() => s.api.call("setStatus", { id: appt.id, status }), msg).then((a) => a && onChanged(a));

  return (
    <>
      <dl className="dl">
        <dt>Patient</dt>
        <dd>{appt.patientId && s.can("patients.read") ? <a href={`#/app/patients/${appt.patientId}`}>{appt.patientName}</a> : appt.patientName}</dd>
        <dt>Service</dt><dd>{serviceName(s.clinic, appt.serviceId)}</dd>
        <dt>With</dt><dd>{practitionerName(s.clinic, appt.practitionerId)}</dd>
        <dt>When</dt><dd>{longDate(appt.date)}, {timeRange(appt.startMin, appt.endMin)}</dd>
        <dt>Contact</dt><dd>{[appt.patientPhone, appt.patientEmail].filter(Boolean).join(" · ") || "–"}</dd>
        {appt.note && <><dt>Patient note</dt><dd>{appt.note}</dd></>}
        <dt>Status</dt><dd><span className={`badge ${appt.status}`}>{STATUS_LABEL[appt.status]}</span></dd>
      </dl>
      {appt.status === "booked" && !moving && (
        <div className="actions start">
          {s.can("appointments.outcome") && (
            <>
              <button className="btn primary" disabled={act.busy || !started} onClick={() => setStatus("completed", "Visit marked as completed")}><Icon name="check" />Completed</button>
              <button className="btn" disabled={act.busy || !started} onClick={() => setStatus("no_show", "Marked as no-show")}>No-show</button>
            </>
          )}
          {s.can("appointments.manage") && (
            <>
              <button className="btn" disabled={act.busy} onClick={() => setMoving(true)}>Move</button>
              <button className="btn danger" disabled={act.busy} onClick={() => setStatus("cancelled", "Appointment cancelled")}>Cancel appointment</button>
            </>
          )}
        </div>
      )}
      {appt.status === "booked" && !started && s.can("appointments.outcome") && !moving && <p className="hint">Outcomes can be recorded once the visit has started.</p>}
      {moving && <Reschedule appt={appt} onCancel={() => setMoving(false)} onMoved={(a) => { setMoving(false); onChanged(a); }} />}
      {act.error?.field && <p className="error">{act.error.message}</p>}
    </>
  );
}

function SlotPicker({ serviceId, practitionerId, date, value, onPick }: {
  serviceId: string; practitionerId: string; date: string; value: Slot | null; onPick: (s: Slot) => void;
}) {
  const s = useSession();
  const slots = useAsync(() => (serviceId && date ? s.api.call("slots", { serviceId, date, ...(practitionerId ? { practitionerId } : {}) }) : Promise.resolve([])), [s.api, serviceId, practitionerId, date]);
  if (!serviceId) return <p className="hint">Choose a service to see free times.</p>;
  if (slots.error) return <ErrorBox message={slots.error} onRetry={slots.reload} />;
  if (!slots.data || slots.loading) return <Loading rows={2} />;
  if (slots.data.length === 0) return <p className="muted">No free times on {longDate(date)}.</p>;
  return (
    <div className="slots" role="group" aria-label="Free times">
      {slots.data.map((sl) => {
        const on = value?.startMin === sl.startMin && value.practitionerId === sl.practitionerId;
        return (
          <button type="button" key={sl.practitionerId + sl.startMin} className="slot" aria-pressed={on} style={on ? { background: "var(--brand)", color: "var(--brand-ink)" } : undefined} onClick={() => onPick(sl)}>
            {formatTime(sl.startMin)}
            {!practitionerId && <small>{practitionerName(s.clinic, sl.practitionerId).replace(/^Dr\. /, "")}</small>}
          </button>
        );
      })}
    </div>
  );
}

function Reschedule({ appt, onCancel, onMoved }: { appt: PublicAppointment; onCancel: () => void; onMoved: (a: PublicAppointment) => void }) {
  const s = useSession();
  const act = useAction();
  const [date, setDate] = useState(appt.date);
  const [slot, setSlot] = useState<Slot | null>(null);
  return (
    <div className="grid" style={{ borderTop: "1px solid var(--line)", paddingTop: "0.9rem" }}>
      <div className="field"><label htmlFor="mv-date">New date</label><input id="mv-date" type="date" value={date} min={s.api.today()} onChange={(e) => { setDate(e.target.value); setSlot(null); }} /></div>
      <SlotPicker serviceId={appt.serviceId} practitionerId="" date={date} value={slot} onPick={setSlot} />
      {act.error && <p className="error">{act.error.message}</p>}
      <div className="actions">
        <button className="btn ghost" onClick={onCancel}>Back</button>
        <button className="btn primary" disabled={!slot || act.busy} onClick={() => slot && act.run(() => s.api.call("reschedule", { id: appt.id, date, startMin: slot.startMin, practitionerId: slot.practitionerId }), "Appointment moved").then((a) => a && onMoved(a))}>
          Move here
        </button>
      </div>
    </div>
  );
}

function NewAppointment({ initialDate, onDone }: { initialDate: string; onDone: (a: PublicAppointment) => void }) {
  const s = useSession();
  const act = useAction();
  const services = s.clinic.services.filter((x) => x.active !== false);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [practitionerId, setPractitionerId] = useState("");
  const [date, setDate] = useState(initialDate < s.api.today() ? s.api.today() : initialDate);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [patientId, setPatientId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const patients = useAsync(() => s.api.call("patients", { search }), [s.api, search]);
  const service = services.find((x) => x.id === serviceId);
  const pracs = s.clinic.practitioners.filter((p) => service?.practitionerIds.includes(p.id) && p.active !== false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!slot) return;
    const base = { serviceId, practitionerId: slot.practitionerId, date, startMin: slot.startMin, note: "" };
    const input = mode === "existing"
      ? { ...base, patientId, patientName: "", patientPhone: "", patientEmail: "" }
      : { ...base, patientName: name, patientPhone: phone, patientEmail: email };
    const a = await act.run(() => s.api.call("book", input), "Appointment booked");
    if (a) onDone(a);
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="segmented" role="group" aria-label="Patient type">
        <button type="button" aria-pressed={mode === "existing"} onClick={() => setMode("existing")}>Existing patient</button>
        <button type="button" aria-pressed={mode === "new"} onClick={() => setMode("new")}>New patient</button>
      </div>
      {mode === "existing" ? (
        <div className="grid" style={{ gap: "0.5rem" }}>
          <div className="field"><label htmlFor="np-search">Find patient</label><input id="np-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone or e-mail" /></div>
          <div className="field">
            <label htmlFor="np-patient">Patient</label>
            <select id="np-patient" value={patientId} onChange={(e) => setPatientId(e.target.value)} required>
              <option value="">Choose…</option>
              {(patients.data ?? []).slice(0, 50).map((p) => <option key={p.id} value={p.id}>{p.fullName}{p.phone ? ` · ${p.phone}` : ""}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <>
          <Field label="Full name" name="patientName" value={name} onChange={setName} error={act.error} autoComplete="off" />
          <div className="row">
            <Field label="Phone" name="patientPhone" value={phone} onChange={setPhone} error={act.error} type="tel" />
            <Field label="E-mail" name="patientEmail" value={email} onChange={setEmail} error={act.error} type="email" />
          </div>
        </>
      )}
      <div className="row">
        <div className="field"><label htmlFor="np-service">Service</label>
          <select id="np-service" value={serviceId} onChange={(e) => { setServiceId(e.target.value); setPractitionerId(""); setSlot(null); }}>
            {services.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.durationMin} min)</option>)}
          </select></div>
        <div className="field"><label htmlFor="np-prac">Practitioner</label>
          <select id="np-prac" value={practitionerId} onChange={(e) => { setPractitionerId(e.target.value); setSlot(null); }}>
            <option value="">Any available</option>
            {pracs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="np-date">Date</label><input id="np-date" type="date" value={date} min={s.api.today()} onChange={(e) => { setDate(e.target.value); setSlot(null); }} /></div>
      </div>
      <SlotPicker serviceId={serviceId} practitionerId={practitionerId} date={date} value={slot} onPick={setSlot} />
      {act.error && !["patientName", "patientPhone", "patientEmail"].includes(act.error.field ?? "") && <p className="error" role="alert">{act.error.message}</p>}
      <div className="actions">
        <button className="btn primary" type="submit" disabled={!slot || act.busy || (mode === "existing" && !patientId)}>{act.busy ? "Booking…" : "Book appointment"}</button>
      </div>
    </form>
  );
}
