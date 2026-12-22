import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Slot } from "../../domain/types.ts";
import type { BookingReceipt } from "../../data/service.ts";
import { ApiError } from "../api.ts";
import type { Api, PublicClinic } from "../api.ts";
import { dayLabel, formatTime, longDate, money, nextDays, timeRange } from "../format.ts";

interface Props {
  api: Api;
  clinic: PublicClinic;
}

type Step = "service" | "time" | "details" | "done";

export function BookingFlow({ api, clinic }: Props) {
  const today = api.today();
  const [step, setStep] = useState<Step>("service");
  const [serviceId, setServiceId] = useState<string>("");
  const [practitionerId, setPractitionerId] = useState<string>("");
  const [date, setDate] = useState(today);
  // Results are tagged with the request they answer, so a stale response is never shown.
  const [result, setResult] = useState<{ key: string; slots?: Slot[]; error?: string }>({ key: "" });
  const [visit, setVisit] = useState(0);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [receipt, setReceipt] = useState<BookingReceipt | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const service = clinic.services.find((s) => s.id === serviceId);
  const pracName = (id: string) => clinic.practitioners.find((p) => p.id === id)?.name ?? id;

  // Move focus to the step heading so keyboard and screen-reader users follow the flow.
  useEffect(() => { heading.current?.focus(); }, [step]);

  const key = `${serviceId}|${date}|${practitionerId}|${visit}`;
  const slots = result.key === key ? result.slots ?? null : null;
  const loadError = result.key === key ? result.error ?? "" : "";

  useEffect(() => {
    if (step !== "time" || !serviceId) return;
    let live = true;
    api.slots(serviceId, date, practitionerId || undefined)
      .then((s) => { if (live) setResult({ key, slots: s }); })
      .catch((e: unknown) => { if (live) setResult({ key, error: e instanceof Error ? e.message : "Could not load times." }); });
    return () => { live = false; };
  }, [api, step, serviceId, date, practitionerId, key]);

  const showTimes = () => { setVisit((v) => v + 1); setStep("time"); };

  const restart = () => {
    setStep("service"); setServiceId(""); setPractitionerId(""); setSlot(null); setReceipt(null); setDate(today);
  };

  return (
    <section className="panel" aria-labelledby="book-h">
      <ol className="steps" aria-label="Booking progress">
        {(["service", "time", "details", "done"] as Step[]).map((s, i) => (
          <li key={s} className={s === step ? "on" : ""} aria-current={s === step ? "step" : undefined}>
            <span>{i + 1}</span> {["Service", "Time", "Your details", "Confirmed"][i]}
          </li>
        ))}
      </ol>

      {step === "service" && (
        <>
          <h2 id="book-h" ref={heading} tabIndex={-1}>What do you need?</h2>
          <div className="services">
            {clinic.services.map((s) => (
              <button key={s.id} className="service" onClick={() => { setServiceId(s.id); setPractitionerId(""); showTimes(); }}>
                <strong>{s.name}</strong>
                <span>{s.durationMin} min · {money(s.priceCents)}</span>
                <small>{s.practitionerIds.map(pracName).join(", ")}</small>
              </button>
            ))}
          </div>
        </>
      )}

      {step === "time" && service && (
        <>
          <h2 id="book-h" ref={heading} tabIndex={-1}>Choose a time for {service.name.toLowerCase()}</h2>
          {service.practitionerIds.length > 1 && (
            <label className="field inline">
              Practitioner
              <select value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)}>
                <option value="">Any available</option>
                {service.practitionerIds.map((id) => <option key={id} value={id}>{pracName(id)}</option>)}
              </select>
            </label>
          )}
          <div className="days" role="group" aria-label="Day">
            {nextDays(today, 14).map((d) => {
              const l = dayLabel(d);
              return (
                <button key={d} className={d === date ? "day on" : "day"} aria-pressed={d === date} onClick={() => setDate(d)}>
                  <small>{l.weekday}</small><strong>{l.day}</strong><small>{l.month}</small>
                </button>
              );
            })}
          </div>
          <div aria-live="polite">
            {loadError && <p className="error">{loadError}</p>}
            {!loadError && slots === null && <p className="muted">Loading times…</p>}
            {slots?.length === 0 && <p className="muted">No free times on {longDate(date)}. Try another day.</p>}
            {slots && slots.length > 0 && (
              <div className="slots">
                {slots.map((s) => (
                  <button key={s.practitionerId + s.startMin} className="slot" onClick={() => { setSlot(s); setStep("details"); }}>
                    {formatTime(s.startMin)}
                    {!practitionerId && service.practitionerIds.length > 1 && <small>{pracName(s.practitionerId).replace(/^Dr\. /, "")}</small>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="link" onClick={() => setStep("service")}>← Change service</button>
        </>
      )}

      {step === "details" && service && slot && (
        <DetailsForm
          summary={`${service.name} with ${pracName(slot.practitionerId)}, ${longDate(date)} at ${timeRange(slot.startMin, slot.endMin)}`}
          onBack={showTimes}
          onSubmit={async (p) => {
            const r = await api.book({ serviceId, practitionerId: slot.practitionerId, date, startMin: slot.startMin, ...p });
            setReceipt(r);
            setStep("done");
          }}
          onSlotTaken={() => { setSlot(null); showTimes(); }}
        />
      )}

      {step === "done" && receipt && service && (
        <>
          <h2 id="book-h" ref={heading} tabIndex={-1}>You're booked</h2>
          <div className="receipt">
            <p><strong>{service.name}</strong> with {pracName(receipt.appointment.practitionerId)}</p>
            <p>{longDate(receipt.appointment.date)}, {timeRange(receipt.appointment.startMin, receipt.appointment.endMin)}</p>
            <dl>
              <dt>Booking reference</dt><dd><code data-testid="ref">{receipt.appointment.id}</code></dd>
              <dt>Cancellation code</dt><dd><code data-testid="code">{receipt.cancelCode}</code></dd>
            </dl>
            <p className="muted">Keep both. You can cancel online up to {clinic.cancelCutoffMin / 60} hours before the appointment under “My booking”.</p>
          </div>
          <button className="primary" onClick={restart}>Book another appointment</button>
        </>
      )}
    </section>
  );
}

interface PatientFields { patientName: string; patientPhone: string; patientEmail: string; note: string }

function DetailsForm(props: {
  summary: string;
  onBack: () => void;
  onSubmit: (p: PatientFields) => Promise<void>;
  onSlotTaken: () => void;
}) {
  const [f, setF] = useState<PatientFields>({ patientName: "", patientPhone: "", patientEmail: "", note: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof PatientFields, string>>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const set = (k: keyof PatientFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({}); setFormError(""); setBusy(true);
    try {
      await props.onSubmit(f);
    } catch (err) {
      if (err instanceof ApiError && err.code === "slot_unavailable") {
        setFormError(err.message);
        setTimeout(props.onSlotTaken, 1800);
      } else if (err instanceof ApiError && err.field && err.field in f) {
        setErrors({ [err.field]: err.message });
      } else {
        setFormError(err instanceof Error ? err.message : "Booking failed.");
      }
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof PatientFields, label: string, type = "text", extra: Record<string, string> = {}) => (
    <div className="field">
      <label htmlFor={`f-${k}`}>{label}</label>
      <input id={`f-${k}`} type={type} value={f[k]} onChange={set(k)} aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `${k}-err` : undefined} {...extra} />
      {errors[k] && <span className="error" id={`${k}-err`}>{errors[k]}</span>}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate>
      <h2 id="book-h" ref={heading} tabIndex={-1}>Your details</h2>
      <p className="summary">{props.summary}</p>
      {field("patientName", "Full name", "text", { autoComplete: "name" })}
      <div className="row">
        {field("patientPhone", "Phone", "tel", { autoComplete: "tel", placeholder: "+216 20 123 456" })}
        {field("patientEmail", "E-mail", "email", { autoComplete: "email" })}
      </div>
      <p className="hint">A phone number or an e-mail is required.</p>
      <label className="field">
        Note for the clinic (optional)
        <textarea value={f.note} onChange={set("note")} maxLength={500} rows={3} />
      </label>
      <div aria-live="assertive">{formError && <p className="error">{formError}</p>}</div>
      <div className="actions">
        <button type="button" className="link" onClick={props.onBack}>← Change time</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? "Booking…" : "Confirm booking"}</button>
      </div>
    </form>
  );
}
