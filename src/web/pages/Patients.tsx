import { useState } from "react";
import type { FormEvent } from "react";
import type { PatientSummary } from "../../data/clinicService.ts";
import type { Patient } from "../../domain/types.ts";
import { age, amount, longDate, shortDate, stamp, STATUS_LABEL, timeRange } from "../format.ts";
import { practitionerName, serviceName, useSession } from "../session.tsx";
import { Empty, Field, Icon, Load, Modal, navigate, useAction, useAsync } from "../ui.tsx";

type SortKey = "fullName" | "lastVisit" | "nextVisit" | "visits";

export function PatientsPage() {
  const s = useSession();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "upcoming" | "consent">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "fullName", dir: 1 });
  const [adding, setAdding] = useState(false);
  const state = useAsync(() => s.api.call("patients", { search }), [s.api, search]);

  const sortBtn = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={key === "visits" ? "right" : undefined}>
      <button onClick={() => setSort((x) => ({ key, dir: x.key === key ? (x.dir === 1 ? -1 : 1) : 1 }))}>{label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
    </th>
  );

  const rows = (list: PatientSummary[]) => list
    .filter((p) => filter === "all" || (filter === "upcoming" ? !!p.nextVisit : p.consentReminders))
    .sort((a, b) => {
      const av = a[sort.key] ?? "", bv = b[sort.key] ?? "";
      return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir;
    });

  return (
    <>
      <div className="page-head">
        <div><h1>Patients</h1><p>{s.user.role === "practitioner" ? "Patients you have seen or will see." : "Everyone with a record at the clinic."}</p></div>
        {s.can("patients.manage") && <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />New patient</button>}
      </div>
      <div className="toolbar">
        <div className="search"><Icon name="search" /><label className="sr-only" htmlFor="p-search">Search patients</label>
          <input id="p-search" className="input" type="search" placeholder="Search by name, phone or e-mail" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="segmented" role="group" aria-label="Filter">
          {([["all", "All"], ["upcoming", "With upcoming visit"], ["consent", "Reminders on"]] as const).map(([k, l]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </div>
      <Load state={state} rows={8}>
        {(list) => {
          const shown = rows(list);
          if (shown.length === 0) return <div className="card"><Empty icon="users" title={search ? `No patient matches “${search}”` : "No patients yet"} /></div>;
          return (
            <div className="table-wrap" tabIndex={0}>
              <table className="data">
                <caption className="sr-only">Patients, {shown.length} shown</caption>
                <thead><tr>{sortBtn("fullName", "Patient")}<th scope="col">Contact</th>{sortBtn("lastVisit", "Last visit")}{sortBtn("nextVisit", "Next visit")}{sortBtn("visits", "Visits")}</tr></thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.id} className="clickable" onClick={() => navigate(`/app/patients/${p.id}`)}>
                      <td><a href={`#/app/patients/${p.id}`} onClick={(e) => e.stopPropagation()}><strong>{p.fullName}</strong></a>{p.birthDate && <small>{age(p.birthDate, s.api.today())} years</small>}</td>
                      <td>{p.phone || "–"}<small>{p.email}</small></td>
                      <td className="num">{p.lastVisit ? shortDate(p.lastVisit) : "–"}</td>
                      <td className="num">{p.nextVisit ? shortDate(p.nextVisit) : "–"}</td>
                      <td className="right num">{p.visits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}
      </Load>
      <Modal title="New patient" open={adding} onClose={() => setAdding(false)}>
        {adding && <PatientForm onSaved={(p) => { setAdding(false); navigate(`/app/patients/${p.id}`); }} />}
      </Modal>
    </>
  );
}

function PatientForm({ patient, onSaved }: { patient?: Patient; onSaved: (p: Patient) => void }) {
  const s = useSession();
  const act = useAction();
  const [f, setF] = useState({
    fullName: patient?.fullName ?? "", phone: patient?.phone ?? "", email: patient?.email ?? "",
    birthDate: patient?.birthDate ?? "", consentReminders: patient?.consentReminders ?? false,
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => (patient ? s.api.call("updatePatient", { id: patient.id, ...f }) : s.api.call("createPatient", f)), patient ? "Patient updated" : "Patient created");
    if (r) onSaved(r);
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Full name" name="fullName" value={f.fullName} onChange={set("fullName")} error={act.error} required />
      <div className="row">
        <Field label="Phone" name="phone" type="tel" value={f.phone} onChange={set("phone")} error={act.error} placeholder="+216 20 123 456" />
        <Field label="E-mail" name="email" type="email" value={f.email} onChange={set("email")} error={act.error} />
      </div>
      <Field label="Date of birth" name="birthDate" type="date" value={f.birthDate} onChange={set("birthDate")} error={act.error} />
      <label className="field check"><input type="checkbox" checked={f.consentReminders} onChange={(e) => setF({ ...f, consentReminders: e.target.checked })} />Patient agreed to appointment reminders</label>
      {act.error && !act.error.field && <p className="error">{act.error.message}</p>}
      {act.error?.field === "consentReminders" && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn primary" type="submit" disabled={act.busy}>{patient ? "Save changes" : "Create patient"}</button></div>
    </form>
  );
}

export function PatientPage({ id }: { id: string }) {
  const s = useSession();
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"visits" | "notes" | "billing">("visits");
  const state = useAsync(() => s.api.call("patient", { id }), [s.api, id, version]);
  const reload = () => setVersion((v) => v + 1);

  return (
    <>
      <a href="#/app/patients" className="small"><Icon name="left" /> All patients</a>
      <Load state={state} rows={6}>
        {(r) => {
          const p = r.patient;
          const tabs = [["visits", `Visits (${r.appointments.length})`] as const,
            ...(r.notes ? [["notes", `Clinical notes (${r.notes.length})`] as const] : []),
            ...(r.invoices ? [["billing", `Invoices (${r.invoices.length})`] as const] : [])];
          const shown = tabs.some(([k]) => k === tab) ? tab : "visits";
          return (
            <>
              <div className="page-head">
                <div style={{ display: "flex", gap: "0.9rem", alignItems: "center" }}>
                  <span className="avatar" style={{ width: 52, height: 52, fontSize: "1.1rem" }} aria-hidden="true">{p.fullName.split(" ").map((x) => x[0]).join("").slice(0, 2)}</span>
                  <div><h1>{p.fullName}</h1><p>{[p.birthDate && `${age(p.birthDate, s.api.today())} years`, `Patient since ${stamp(p.createdAt).split(",")[0]}`].filter(Boolean).join(" · ")}</p></div>
                </div>
                {s.can("patients.manage") && <button className="btn" onClick={() => setEditing(true)}>Edit details</button>}
              </div>
              <div className="grid two">
                <section className="card">
                  <div className="tabs" role="tablist" aria-label="Patient record">
                    {tabs.map(([k, label]) => <button key={k} role="tab" id={`tab-${k}`} aria-selected={shown === k} aria-controls={`panel-${k}`} onClick={() => setTab(k)}>{label}</button>)}
                  </div>
                  <div role="tabpanel" id={`panel-${shown}`} aria-labelledby={`tab-${shown}`} style={{ paddingTop: "0.75rem" }}>
                    {shown === "visits" && (r.appointments.length === 0 ? <Empty icon="calendar" title="No visits yet" /> : (
                      <ul className="list">{r.appointments.map((a) => (
                        <li key={a.id}>
                          <span className="who"><strong>{longDate(a.date)}</strong><small>{timeRange(a.startMin, a.endMin)} · {serviceName(s.clinic, a.serviceId)} · {practitionerName(s.clinic, a.practitionerId)}</small></span>
                          <span className={`badge ${a.status}`}>{STATUS_LABEL[a.status]}</span>
                        </li>))}
                      </ul>
                    ))}
                    {shown === "notes" && r.notes && <Notes patientId={p.id} notes={r.notes} onAdded={reload} />}
                    {shown === "billing" && r.invoices && (r.invoices.length === 0 ? <Empty icon="receipt" title="No invoices" /> : (
                      <ul className="list">{r.invoices.map((i) => (
                        <li key={i.id}><span className="who"><strong>{i.number}</strong><small>{i.lines.map((l) => l.description).join(", ")}</small></span>
                          <span className="num">{amount(i.totalCents, s.clinic.currency)}</span><span className={`badge ${i.status}`}>{STATUS_LABEL[i.status]}</span></li>))}
                      </ul>
                    ))}
                  </div>
                </section>
                <section className="card" aria-labelledby="contact-h">
                  <div className="card-head"><h2 id="contact-h">Details</h2></div>
                  <dl className="dl">
                    <dt>Phone</dt><dd>{p.phone || "–"}</dd>
                    <dt>E-mail</dt><dd>{p.email || "–"}</dd>
                    <dt>Born</dt><dd>{p.birthDate ? longDate(p.birthDate) : "–"}</dd>
                    <dt>Reminders</dt><dd>{p.consentReminders ? <span className="badge active">Consented</span> : <span className="badge inactive">No consent</span>}</dd>
                  </dl>
                  <p className="hint" style={{ marginTop: "0.9rem" }}><Icon name="shield" /> Opening this record was recorded in the audit log.</p>
                </section>
              </div>
              <Modal title="Edit patient" open={editing} onClose={() => setEditing(false)}>
                {editing && <PatientForm patient={p} onSaved={() => { setEditing(false); reload(); }} />}
              </Modal>
            </>
          );
        }}
      </Load>
    </>
  );
}

function Notes({ patientId, notes, onAdded }: { patientId: string; notes: { id: string; text: string; authorName: string; createdAt: string }[]; onAdded: () => void }) {
  const s = useSession();
  const act = useAction();
  const [text, setText] = useState("");
  return (
    <div className="grid">
      {s.can("notes.write") && (
        <form onSubmit={async (e) => { e.preventDefault(); if (await act.run(() => s.api.call("addNote", { id: patientId, text }), "Note added")) { setText(""); onAdded(); } }} noValidate>
          <Field label="New clinical note" name="text" value={text} onChange={setText} error={act.error} textarea hint="Visible to practitioners only." />
          <div className="actions"><button className="btn primary" disabled={act.busy || !text.trim()}>Add note</button></div>
        </form>
      )}
      {notes.length === 0 ? <Empty icon="file" title="No clinical notes yet" /> : notes.map((n) => (
        <div key={n.id} className="note"><span>{n.text}</span><small>{n.authorName} · {stamp(n.createdAt)}</small></div>
      ))}
    </div>
  );
}
