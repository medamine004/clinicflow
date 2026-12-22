import { useState } from "react";
import type { FormEvent } from "react";
import { ROLE_LABEL } from "../../domain/permissions.ts";
import type { Practitioner, Role, Service, StaffUser, WorkingBlock } from "../../domain/types.ts";
import { amount, formatTime } from "../format.ts";
import { useSession } from "../session.tsx";
import { Field, Icon, Load, Modal, useAction, useAsync } from "../ui.tsx";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return (h ?? 0) * 60 + (m ?? 0); };

export function SettingsPage() {
  const [tab, setTab] = useState<"clinic" | "team" | "services" | "staff">("clinic");
  const tabs = [["clinic", "Clinic"], ["team", "Practitioners"], ["services", "Services"], ["staff", "Staff accounts"]] as const;
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><p>Booking rules, practitioners, services and who can sign in.</p></div></div>
      <div className="tabs" role="tablist" aria-label="Settings">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === "clinic" && <ClinicSettingsForm />}
      {tab === "team" && <Practitioners />}
      {tab === "services" && <Services />}
      {tab === "staff" && <StaffAccounts />}
    </>
  );
}

function ClinicSettingsForm() {
  const s = useSession();
  const act = useAction();
  const c = s.clinic;
  const [f, setF] = useState({
    name: c.name, timezoneLabel: c.timezoneLabel, slotStepMin: String(c.slotStepMin), minLeadMin: String(c.minLeadMin),
    maxDaysAhead: String(c.maxDaysAhead), cancelCutoffMin: String(c.cancelCutoffMin), currency: c.currency,
    invoicePrefix: c.invoicePrefix, reminderLeadHours: String(c.reminderLeadHours),
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = { ...f, slotStepMin: Number(f.slotStepMin), minLeadMin: Number(f.minLeadMin), maxDaysAhead: Number(f.maxDaysAhead),
      cancelCutoffMin: Number(f.cancelCutoffMin), reminderLeadHours: Number(f.reminderLeadHours) };
    if (await act.run(() => s.api.call("updateSettings", input), "Settings saved")) await s.refresh();
  }
  return (
    <form className="card" onSubmit={submit} noValidate style={{ maxWidth: 760 }}>
      <div className="row">
        <Field label="Clinic name" name="name" value={f.name} onChange={set("name")} error={act.error} />
        <Field label="Time zone label" name="timezoneLabel" value={f.timezoneLabel} onChange={set("timezoneLabel")} error={act.error} hint="Shown to patients next to times." />
      </div>
      <div className="row">
        <div className="field"><label htmlFor="st-step">Booking grid</label>
          <select id="st-step" value={f.slotStepMin} onChange={(e) => set("slotStepMin")(e.target.value)}>{[5, 10, 15, 20, 30, 60].map((v) => <option key={v} value={v}>Every {v} minutes</option>)}</select></div>
        <Field label="Minimum notice (minutes)" name="minLeadMin" type="number" value={f.minLeadMin} onChange={set("minLeadMin")} error={act.error} />
        <Field label="Book up to (days ahead)" name="maxDaysAhead" type="number" value={f.maxDaysAhead} onChange={set("maxDaysAhead")} error={act.error} />
      </div>
      <div className="row">
        <Field label="Online cancellation cut-off (minutes)" name="cancelCutoffMin" type="number" value={f.cancelCutoffMin} onChange={set("cancelCutoffMin")} error={act.error} />
        <Field label="Reminder lead time (hours)" name="reminderLeadHours" type="number" value={f.reminderLeadHours} onChange={set("reminderLeadHours")} error={act.error} />
      </div>
      <div className="row">
        <Field label="Currency" name="currency" value={f.currency} onChange={set("currency")} error={act.error} hint="Three-letter code, e.g. TND, EUR." />
        <Field label="Invoice prefix" name="invoicePrefix" value={f.invoicePrefix} onChange={set("invoicePrefix")} error={act.error} hint={`Next numbers look like ${f.invoicePrefix || "CF"}-${s.api.today().slice(0, 4)}-0001.`} />
      </div>
      {act.error && !act.error.field && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn primary" disabled={act.busy}>Save settings</button></div>
    </form>
  );
}

function Practitioners() {
  const s = useSession();
  const [editing, setEditing] = useState<Practitioner | "new" | null>(null);
  return (
    <>
      <div className="actions"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />Add practitioner</button></div>
      <div className="table-wrap" tabIndex={0}><table className="data">
        <caption className="sr-only">Practitioners</caption>
        <thead><tr><th scope="col">Name</th><th scope="col">Working hours</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{s.clinic.practitioners.map((p) => (
          <tr key={p.id}>
            <td><strong>{p.name}</strong><small>{p.title}</small></td>
            <td className="small">{summariseHours(p.hours)}</td>
            <td><span className={`badge ${p.active === false ? "inactive" : "active"}`}>{p.active === false ? "Inactive" : "Active"}</span></td>
            <td className="right"><button className="btn sm" onClick={() => setEditing(p)}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>
      <Modal title={editing === "new" ? "Add practitioner" : "Edit practitioner"} open={!!editing} onClose={() => setEditing(null)}>
        {editing && <PractitionerForm p={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

function summariseHours(hours: WorkingBlock[]): string {
  if (!hours.length) return "No working hours";
  const byDay = new Map<number, string[]>();
  for (const h of [...hours].sort((a, b) => a.startMin - b.startMin)) byDay.set(h.weekday, [...(byDay.get(h.weekday) ?? []), `${formatTime(h.startMin)}–${formatTime(h.endMin)}`]);
  return [...byDay.entries()].sort(([a], [b]) => a - b).map(([d, r]) => `${WEEKDAYS[d]!.slice(0, 3)} ${r.join(", ")}`).join(" · ");
}

function PractitionerForm({ p, onDone }: { p: Practitioner | null; onDone: () => void }) {
  const s = useSession();
  const act = useAction();
  const [name, setName] = useState(p?.name ?? "");
  const [title, setTitle] = useState(p?.title ?? "");
  const [active, setActive] = useState(p?.active !== false);
  const [hours, setHours] = useState<WorkingBlock[]>(p?.hours ?? [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMin: 540, endMin: 1020 })));
  const setBlock = (i: number, patch: Partial<WorkingBlock>) => setHours(hours.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await act.run(() => s.api.call("savePractitioner", { ...(p ? { id: p.id } : {}), name, title, hours, active }), "Practitioner saved")) { await s.refresh(); onDone(); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <div className="row">
        <Field label="Name" name="name" value={name} onChange={setName} error={act.error} />
        <Field label="Title" name="title" value={title} onChange={setTitle} error={act.error} placeholder="General practitioner" />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="hours-grid">
        <legend className="field" style={{ marginBottom: "0.4rem" }}>Working hours</legend>
        {hours.map((h, i) => (
          <div key={i} className="hours-row">
            <select aria-label={`Day of period ${i + 1}`} className="input" value={h.weekday} onChange={(e) => setBlock(i, { weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</select>
            <input aria-label={`Start of period ${i + 1}`} className="input" type="time" step={900} value={formatTime(h.startMin)} onChange={(e) => setBlock(i, { startMin: toMin(e.target.value) })} />
            <input aria-label={`End of period ${i + 1}`} className="input" type="time" step={900} value={formatTime(h.endMin)} onChange={(e) => setBlock(i, { endMin: toMin(e.target.value) })} />
            <button type="button" className="btn ghost sm" aria-label={`Remove period ${i + 1}`} onClick={() => setHours(hours.filter((_, j) => j !== i))}><Icon name="close" /></button>
          </div>
        ))}
        <div><button type="button" className="btn sm" onClick={() => setHours([...hours, { weekday: 1, startMin: 540, endMin: 720 }])}><Icon name="plus" />Add period</button></div>
      </fieldset>
      <label className="field check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (bookable)</label>
      {act.error && (act.error.field?.startsWith("hours") || !act.error.field) && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn primary" disabled={act.busy}>Save</button></div>
    </form>
  );
}

function Services() {
  const s = useSession();
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  return (
    <>
      <div className="actions"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />Add service</button></div>
      <div className="table-wrap" tabIndex={0}><table className="data">
        <caption className="sr-only">Services</caption>
        <thead><tr><th scope="col">Service</th><th scope="col" className="right">Duration</th><th scope="col" className="right">Price</th><th scope="col">Practitioners</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{s.clinic.services.map((x) => (
          <tr key={x.id}>
            <td><strong>{x.name}</strong></td>
            <td className="right num">{x.durationMin} min</td>
            <td className="right num">{amount(x.priceCents, s.clinic.currency)}</td>
            <td className="small">{x.practitionerIds.map((id) => s.clinic.practitioners.find((p) => p.id === id)?.name ?? id).join(", ")}</td>
            <td><span className={`badge ${x.active === false ? "inactive" : "active"}`}>{x.active === false ? "Inactive" : "Active"}</span></td>
            <td className="right"><button className="btn sm" onClick={() => setEditing(x)}>Edit</button></td>
          </tr>
        ))}</tbody>
      </table></div>
      <Modal title={editing === "new" ? "Add service" : "Edit service"} open={!!editing} onClose={() => setEditing(null)}>
        {editing && <ServiceForm svc={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

function ServiceForm({ svc, onDone }: { svc: Service | null; onDone: () => void }) {
  const s = useSession();
  const act = useAction();
  const [name, setName] = useState(svc?.name ?? "");
  const [duration, setDuration] = useState(String(svc?.durationMin ?? 30));
  const [price, setPrice] = useState(svc ? (svc.priceCents / 100).toFixed(2) : "");
  const [pracs, setPracs] = useState<string[]>(svc?.practitionerIds ?? []);
  const [active, setActive] = useState(svc?.active !== false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const priceCents = Math.round(Number(price.replace(",", ".")) * 100);
    const input = { ...(svc ? { id: svc.id } : {}), name, durationMin: Number(duration), priceCents: Number.isFinite(priceCents) ? priceCents : -1, practitionerIds: pracs, active };
    if (await act.run(() => s.api.call("saveService", input), "Service saved")) { await s.refresh(); onDone(); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Name" name="name" value={name} onChange={setName} error={act.error} />
      <div className="row">
        <Field label="Duration (minutes)" name="durationMin" type="number" value={duration} onChange={setDuration} error={act.error} />
        <Field label={`Price (${s.clinic.currency})`} name="priceCents" value={price} onChange={setPrice} error={act.error} />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field">Offered by</legend>
        {s.clinic.practitioners.map((p) => (
          <label key={p.id} className="field check"><input type="checkbox" checked={pracs.includes(p.id)} onChange={(e) => setPracs(e.target.checked ? [...pracs, p.id] : pracs.filter((x) => x !== p.id))} />{p.name}</label>
        ))}
        {act.error?.field === "practitionerIds" && <p className="error">{act.error.message}</p>}
      </fieldset>
      <label className="field check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (bookable)</label>
      {act.error && !act.error.field && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn primary" disabled={act.busy}>Save</button></div>
    </form>
  );
}

function StaffAccounts() {
  const s = useSession();
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<StaffUser | "new" | null>(null);
  const state = useAsync(() => s.api.call("staff"), [s.api, version]);
  return (
    <>
      <div className="actions"><button className="btn primary" onClick={() => setEditing("new")}><Icon name="plus" />Add account</button></div>
      <Load state={state}>
        {(list) => (
          <div className="table-wrap" tabIndex={0}><table className="data">
            <caption className="sr-only">Staff accounts</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.name}</strong><small>{u.email}</small></td>
                <td><span className="badge role">{ROLE_LABEL[u.role]}</span></td>
                <td><span className={`badge ${u.active === false ? "inactive" : "active"}`}>{u.active === false ? "Deactivated" : "Active"}</span></td>
                <td className="right"><button className="btn sm" onClick={() => setEditing(u)}>Edit</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Load>
      <Modal title={editing === "new" ? "Add staff account" : "Edit staff account"} open={!!editing} onClose={() => setEditing(null)}>
        {editing && <StaffForm user={editing === "new" ? null : editing} onDone={() => { setEditing(null); setVersion((v) => v + 1); }} />}
      </Modal>
    </>
  );
}

function StaffForm({ user, onDone }: { user: StaffUser | null; onDone: () => void }) {
  const s = useSession();
  const act = useAction();
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "reception");
  const [practitionerId, setPractitionerId] = useState(user?.practitionerId ?? "");
  const [password, setPassword] = useState("");
  const [active, setActive] = useState(user?.active !== false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const link = role === "practitioner" && practitionerId ? { practitionerId } : {};
    const r = user
      ? await act.run(() => s.api.call("updateStaff", { id: user.id, name, role, active, ...link }), "Account updated")
      : await act.run(() => s.api.call("createStaff", { name, email, role, password, ...link }), "Account created");
    if (r) onDone();
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Name" name="name" value={name} onChange={setName} error={act.error} />
      {!user && <Field label="E-mail (sign-in)" name="email" type="email" value={email} onChange={setEmail} error={act.error} />}
      <div className="row">
        <div className="field"><label htmlFor="sf-role">Role</label>
          <select id="sf-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>{(["admin", "reception", "practitioner"] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
        {role === "practitioner" && (
          <div className="field"><label htmlFor="sf-prac">Practitioner profile</label>
            <select id="sf-prac" value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)} aria-invalid={act.error?.field === "practitionerId"}>
              <option value="">Choose…</option>{s.clinic.practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {act.error?.field === "practitionerId" && <span className="error">{act.error.message}</span>}</div>
        )}
      </div>
      {!user && <Field label="Initial password" name="password" type="password" value={password} onChange={setPassword} error={act.error} hint="At least 12 characters. Ask the person to change it after signing in." autoComplete="new-password" />}
      {user && <label className="field check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (can sign in)</label>}
      {act.error && !act.error.field && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn primary" disabled={act.busy}>Save</button></div>
    </form>
  );
}
