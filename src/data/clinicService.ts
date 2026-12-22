// ClinicFlow v2 application service: every staff action goes through here.
// Each method checks the caller's role, validates input, runs in one transaction and writes an audit entry.
// The REST API (server/) and the in-browser demo (src/web/demoApi.ts) both call this class.

import { assertBillable, assertInvoiceTransition, linesFor, nextInvoiceNumber, total } from "../domain/billing.ts";
import { authorize, can, scopedPractitioner } from "../domain/permissions.ts";
import type { Permission } from "../domain/permissions.ts";
import { dueReminders } from "../domain/reminders.ts";
import { buildReport } from "../domain/reports.ts";
import type { Report } from "../domain/reports.ts";
import { assertCanCancel, assertCanSetOutcome, findService, prepareBooking } from "../domain/scheduling.ts";
import {
  isoDate, noteInput, parse, password as passwordSchema, patientInput, practitionerInput, serviceInput,
  settingsInput, staffInput, staffUpdate,
} from "../domain/schemas.ts";
import { addDays, daysBetween } from "../domain/time.ts";
import { DomainError } from "../domain/types.ts";
import type {
  Appointment, AuditEntry, BookingInput, Clinic, ClinicalNote, ClinicSettings, Invoice, ISODate, Now, Patient,
  Practitioner, Reminder, Service, StaffUser,
} from "../domain/types.ts";
import { BookingService, toPublic } from "./service.ts";
import type { PublicAppointment } from "./service.ts";
import type { ClinicStore, StaffRecord } from "./store.ts";

/** Sends reminders. No provider is bundled: without one, reminders are recorded as "not sent". */
export interface Notifier {
  readonly name: string;
  send(r: Reminder): Promise<void>;
}

export interface ClinicDeps {
  store: ClinicStore;
  now: () => Now;
  newId: () => string;
  newCode: () => string;
  timestamp: () => string;
  hashPassword: (password: string) => string;
  verifyPassword: (password: string, hash: string) => boolean;
  notifier?: Notifier;
}

export const DEFAULT_SETTINGS: Omit<ClinicSettings, "name"> = {
  timezoneLabel: "Clinic local time", slotStepMin: 15, minLeadMin: 60, maxDaysAhead: 60, cancelCutoffMin: 120,
  currency: "TND", invoicePrefix: "CF", reminderLeadHours: 24,
};

export interface PatientSummary extends Patient {
  visits: number;
  lastVisit: ISODate | null;
  nextVisit: ISODate | null;
}

export interface PatientRecord {
  patient: Patient;
  appointments: PublicAppointment[];
  /** Only for roles with billing access. */
  invoices: Invoice[] | null;
  /** Only for practitioners. */
  notes: (ClinicalNote & { authorName: string })[] | null;
}

export interface Dashboard {
  date: ISODate;
  today: PublicAppointment[];
  counts: { booked: number; completed: number; noShow: number; cancelled: number };
  week: Report;
  outstanding: { count: number; totalCents: number } | null;
  remindersDue: number | null;
  recentActivity: AuditEntry[] | null;
}

const publicStaff = (s: StaffRecord): StaffUser => {
  const { passwordHash: _h, ...rest } = s;
  void _h;
  return rest;
};
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export class ClinicService {
  readonly booking: BookingService;
  private readonly d: ClinicDeps;

  constructor(deps: ClinicDeps) {
    this.d = deps;
    this.booking = new BookingService({
      clinic: () => this.clinic(),
      store: deps.store,
      now: deps.now,
      newId: deps.newId,
      newCode: deps.newCode,
      timestamp: deps.timestamp,
      linkPatient: (p) => this.findOrCreatePatient(p),
    });
  }

  // --- configuration ---------------------------------------------------------
  clinic(): Clinic & ClinicSettings {
    const s = this.d.store.getSettings();
    if (!s) throw new DomainError("not_configured", "The clinic has not been set up yet.");
    return { ...s, practitioners: this.d.store.practitioners.list(), services: this.d.store.services.list() };
  }

  /** First start: copies a clinic definition into an empty store. Does nothing if settings exist. */
  static seed(store: ClinicStore, clinic: Clinic, extra: Partial<ClinicSettings> = {}): void {
    if (store.getSettings()) return;
    store.transaction(() => {
      const { practitioners, services, ...rest } = clinic;
      store.saveSettings({ ...DEFAULT_SETTINGS, ...rest, ...extra });
      for (const p of practitioners) store.practitioners.insert({ active: true, ...p });
      for (const s of services) store.services.insert({ active: true, ...s });
    });
  }

  // --- authentication ----------------------------------------------------------
  authenticate(email: string, password: string): StaffUser | null {
    const rec = this.d.store.staff.list({ email: email.trim().toLowerCase() })[0];
    if (!rec || rec.active === false || !this.d.verifyPassword(password, rec.passwordHash)) return null;
    return publicStaff(rec);
  }

  /** Re-reads the user, so a deactivated account or changed role takes effect immediately. */
  currentUser(id: string): StaffUser | null {
    const rec = this.d.store.staff.get(id);
    return rec && rec.active !== false ? publicStaff(rec) : null;
  }

  // --- helpers ---------------------------------------------------------------------
  private tx<T>(fn: () => T): T {
    return this.d.store.transaction(fn);
  }

  private log(actor: StaffUser, action: string, entity: string, entityId: string, detail = ""): void {
    this.d.store.appendAudit({
      id: this.d.newId(), at: this.d.timestamp(), actorId: actor.id, actorName: actor.name, action, entity, entityId, detail,
    });
  }

  private mustAppointment(id: string): Appointment {
    const a = this.d.store.get(id);
    if (!a) throw new DomainError("appointment_not_found", "Appointment not found.");
    return a;
  }

  private mustPatient(id: string): Patient {
    const p = this.d.store.patients.get(id);
    if (!p) throw new DomainError("patient_not_found", "Patient not found.");
    return p;
  }

  /** Practitioners may only act on their own appointments. */
  private assertAppointmentScope(actor: StaffUser, a: Appointment): void {
    const own = scopedPractitioner(actor);
    if (own && a.practitionerId !== own) throw new DomainError("forbidden", "This appointment belongs to another practitioner.");
  }

  /** Practitioners may only open records of patients they have an appointment with. */
  private assertPatientScope(actor: StaffUser, patientId: string): void {
    const own = scopedPractitioner(actor);
    if (own && this.d.store.listAppointments({ patientId, practitionerId: own }).length === 0) {
      throw new DomainError("forbidden", "You can only open records of your own patients.");
    }
  }

  private findOrCreatePatient(p: { patientName: string; patientPhone: string; patientEmail: string }): string {
    // Same name and same phone (or e-mail when there is no phone) is treated as the same person.
    const match = this.d.store.patients.list().find((x) => norm(x.fullName) === norm(p.patientName)
      && ((p.patientPhone && x.phone.replace(/\s/g, "") === p.patientPhone.replace(/\s/g, ""))
        || (!p.patientPhone && p.patientEmail && x.email === p.patientEmail)));
    if (match) return match.id;
    const patient: Patient = {
      id: this.d.newId(), fullName: p.patientName, phone: p.patientPhone, email: p.patientEmail, birthDate: "",
      consentReminders: false, createdAt: this.d.timestamp(),
    };
    this.d.store.patients.insert(patient);
    return patient.id;
  }

  // --- dashboard & schedule ---------------------------------------------------------
  dashboard(actor: StaffUser): Dashboard {
    authorize(actor, "agenda.read");
    const today = this.d.now().date;
    const own = scopedPractitioner(actor);
    const list = this.d.store.listByDate(today).filter((a) => !own || a.practitionerId === own)
      .sort((a, b) => a.startMin - b.startMin);
    const count = (s: Appointment["status"]) => list.filter((a) => a.status === s).length;
    const issued = can(actor, "billing.manage") ? this.d.store.invoices.list({ status: "issued" }) : null;
    return {
      date: today,
      today: list.map(toPublic),
      counts: { booked: count("booked"), completed: count("completed"), noShow: count("no_show"), cancelled: count("cancelled") },
      week: this.reportFor(actor, addDays(today, -6), today),
      outstanding: issued ? { count: issued.length, totalCents: issued.reduce((s, i) => s + i.totalCents, 0) } : null,
      remindersDue: can(actor, "reminders.manage") ? this.pendingReminders().length : null,
      recentActivity: can(actor, "audit.read") ? this.d.store.listAudit({ limit: 8 }) : null,
    };
  }

  schedule(actor: StaffUser, from: ISODate, days = 1): { from: ISODate; to: ISODate; appointments: PublicAppointment[] } {
    authorize(actor, "agenda.read");
    parse(isoDate, from);
    const span = Math.min(Math.max(1, Math.floor(days)), 14);
    const to = addDays(from, span - 1);
    const own = scopedPractitioner(actor);
    const list = this.d.store.listAppointments({ from, to, ...(own ? { practitionerId: own } : {}) })
      .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
    return { from, to, appointments: list.map(toPublic) };
  }

  /** Booking made by reception: same rules as online booking, optionally for an existing patient record. */
  staffBook(actor: StaffUser, input: BookingInput & { patientId?: string }): PublicAppointment {
    authorize(actor, "appointments.manage");
    return this.tx(() => {
      let fields = input;
      if (input.patientId) {
        const p = this.mustPatient(input.patientId);
        fields = { ...input, patientName: p.fullName, patientPhone: p.phone, patientEmail: p.email };
      }
      const receipt = this.booking.book(fields);
      if (input.patientId && receipt.appointment.patientId !== input.patientId) {
        const a = this.mustAppointment(receipt.appointment.id);
        this.d.store.updateAppointment({ ...a, patientId: input.patientId });
        receipt.appointment.patientId = input.patientId;
      }
      this.log(actor, "appointment.create", "appointment", receipt.appointment.id, `${input.date} ${input.startMin}`);
      return receipt.appointment;
    });
  }

  reschedule(actor: StaffUser, id: string, to: { date: ISODate; startMin: number; practitionerId: string }): PublicAppointment {
    authorize(actor, "appointments.manage");
    return this.tx(() => {
      const a = this.mustAppointment(id);
      if (a.status !== "booked") throw new DomainError("not_reschedulable", "Only booked appointments can be moved.");
      const others = this.d.store.listByDate(to.date).filter((x) => x.id !== id);
      const fields = prepareBooking(this.clinic(), others, {
        serviceId: a.serviceId, practitionerId: to.practitionerId, date: to.date, startMin: to.startMin,
        patientName: a.patientName, patientPhone: a.patientPhone, patientEmail: a.patientEmail, note: a.note,
      }, this.d.now());
      const moved: Appointment = { ...a, practitionerId: fields.practitionerId, date: fields.date, startMin: fields.startMin, endMin: fields.endMin };
      this.d.store.updateAppointment(moved);
      // A reminder already queued for the old time would be wrong now.
      for (const r of this.d.store.reminders.list({ appointmentId: id })) {
        if (r.status === "queued") this.d.store.reminders.update({ ...r, status: "cancelled", updatedAt: this.d.timestamp() });
      }
      this.log(actor, "appointment.reschedule", "appointment", id, `${a.date} ${a.startMin} -> ${moved.date} ${moved.startMin}`);
      return toPublic(moved);
    });
  }

  setStatus(actor: StaffUser, id: string, status: "cancelled" | "completed" | "no_show"): PublicAppointment {
    authorize(actor, status === "cancelled" ? "appointments.manage" : "appointments.outcome");
    return this.tx(() => {
      const a = this.mustAppointment(id);
      this.assertAppointmentScope(actor, a);
      if (status === "cancelled") assertCanCancel(this.clinic(), a, "staff", this.d.now());
      else assertCanSetOutcome(a, status, this.d.now());
      this.d.store.setStatus(id, status);
      this.log(actor, `appointment.${status}`, "appointment", id);
      return toPublic({ ...a, status });
    });
  }

  // --- patients ----------------------------------------------------------------------
  listPatients(actor: StaffUser, q: { search?: string; limit?: number } = {}): PatientSummary[] {
    authorize(actor, "patients.read");
    const own = scopedPractitioner(actor);
    const appts = this.d.store.listAppointments(own ? { practitionerId: own } : {});
    const byPatient = new Map<string, Appointment[]>();
    for (const a of appts) if (a.patientId) byPatient.set(a.patientId, [...(byPatient.get(a.patientId) ?? []), a]);
    const today = this.d.now().date;
    const needle = norm(q.search ?? "");
    const digits = needle.replace(/\D/g, "");
    return this.d.store.patients.list()
      .filter((p) => !own || byPatient.has(p.id))
      .filter((p) => !needle || norm(p.fullName).includes(needle) || p.email.includes(needle)
        || (digits.length >= 3 && p.phone.replace(/\D/g, "").includes(digits)))
      .map((p) => {
        const list = (byPatient.get(p.id) ?? []).filter((a) => a.status !== "cancelled");
        const past = list.filter((a) => a.date < today || a.status !== "booked").map((a) => a.date).sort();
        const next = list.filter((a) => a.status === "booked" && a.date >= today).map((a) => a.date).sort();
        return { ...p, visits: list.filter((a) => a.status === "completed").length, lastVisit: past.at(-1) ?? null, nextVisit: next[0] ?? null };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .slice(0, Math.min(q.limit ?? 500, 500));
  }

  getPatient(actor: StaffUser, id: string): PatientRecord {
    authorize(actor, "patients.read");
    return this.tx(() => {
      const patient = this.mustPatient(id);
      this.assertPatientScope(actor, id);
      const appointments = this.d.store.listAppointments({ patientId: id })
        .sort((a, b) => b.date.localeCompare(a.date) || b.startMin - a.startMin).map(toPublic);
      const invoices = can(actor, "billing.manage") ? this.d.store.invoices.list({ patientId: id }) : null;
      let notes: PatientRecord["notes"] = null;
      if (can(actor, "notes.read")) {
        const names = new Map(this.d.store.staff.list().map((s) => [s.id, s.name]));
        notes = this.d.store.notes.list({ patientId: id }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((n) => ({ ...n, authorName: names.get(n.authorId) ?? "Former staff member" }));
      }
      // Access to health records is logged, including who read clinical notes.
      this.log(actor, notes ? "patient.view_with_notes" : "patient.view", "patient", id);
      return { patient, appointments, invoices, notes };
    });
  }

  createPatient(actor: StaffUser, input: unknown): Patient {
    authorize(actor, "patients.manage");
    const v = parse(patientInput, input);
    return this.tx(() => {
      const dup = this.d.store.patients.list().find((p) => norm(p.fullName) === norm(v.fullName)
        && ((v.phone && p.phone.replace(/\s/g, "") === v.phone.replace(/\s/g, "")) || (v.email && p.email === v.email)));
      if (dup) throw new DomainError("patient_exists", "A patient with this name and contact already exists.", "fullName");
      const patient: Patient = { id: this.d.newId(), ...v, createdAt: this.d.timestamp() };
      this.d.store.patients.insert(patient);
      this.log(actor, "patient.create", "patient", patient.id);
      return patient;
    });
  }

  updatePatient(actor: StaffUser, id: string, input: unknown): Patient {
    authorize(actor, "patients.manage");
    const v = parse(patientInput, input);
    return this.tx(() => {
      const before = this.mustPatient(id);
      const after: Patient = { ...before, ...v };
      this.d.store.patients.update(after);
      const changed = (Object.keys(v) as (keyof typeof v)[]).filter((k) => before[k] !== after[k]);
      this.log(actor, "patient.update", "patient", id, changed.join(", "));
      return after;
    });
  }

  addNote(actor: StaffUser, patientId: string, input: unknown): ClinicalNote {
    authorize(actor, "notes.write");
    const { text } = parse(noteInput, input);
    return this.tx(() => {
      this.mustPatient(patientId);
      this.assertPatientScope(actor, patientId);
      const note: ClinicalNote = {
        id: this.d.newId(), patientId, practitionerId: actor.practitionerId ?? "", authorId: actor.id, text, createdAt: this.d.timestamp(),
      };
      this.d.store.notes.insert(note);
      this.log(actor, "note.create", "patient", patientId);
      return note;
    });
  }

  // --- billing -------------------------------------------------------------------------
  listInvoices(actor: StaffUser, q: { status?: Invoice["status"] } = {}): (Invoice & { patientName: string })[] {
    authorize(actor, "billing.manage");
    const names = new Map(this.d.store.patients.list().map((p) => [p.id, p.fullName]));
    return this.d.store.invoices.list(q.status ? { status: q.status } : {})
      .sort((a, b) => b.number.localeCompare(a.number))
      .map((i) => ({ ...i, patientName: names.get(i.patientId) ?? "Unknown patient" }));
  }

  /** Completed visits with no active invoice yet. */
  billable(actor: StaffUser): PublicAppointment[] {
    authorize(actor, "billing.manage");
    const billed = new Set(this.d.store.invoices.list().filter((i) => i.status !== "void").map((i) => i.appointmentId));
    return this.d.store.listAppointments({}).filter((a) => a.status === "completed" && !billed.has(a.id))
      .sort((a, b) => b.date.localeCompare(a.date)).map(toPublic);
  }

  createInvoice(actor: StaffUser, appointmentId: string): Invoice {
    authorize(actor, "billing.manage");
    return this.tx(() => {
      const a = this.mustAppointment(appointmentId);
      const all = this.d.store.invoices.list();
      assertBillable(a, all);
      if (!a.patientId) throw new DomainError("no_patient", "Link this visit to a patient record first.");
      const service = findService(this.clinic(), a.serviceId);
      const settings = this.d.store.getSettings()!;
      const lines = linesFor(a, service);
      const invoice: Invoice = {
        id: this.d.newId(), number: nextInvoiceNumber(settings.invoicePrefix, Number(this.d.now().date.slice(0, 4)), all),
        appointmentId, patientId: a.patientId, lines, totalCents: total(lines), status: "issued",
        issuedAt: this.d.timestamp(), paidAt: null, paymentMethod: null,
      };
      this.d.store.invoices.insert(invoice);
      this.log(actor, "invoice.issue", "invoice", invoice.id, invoice.number);
      return invoice;
    });
  }

  markPaid(actor: StaffUser, id: string, method: string): Invoice {
    authorize(actor, "billing.manage");
    if (!["cash", "card", "transfer", "insurance"].includes(method)) {
      throw new DomainError("invalid_field", "Choose cash, card, transfer or insurance.", "method");
    }
    return this.tx(() => {
      const inv = this.mustInvoice(id);
      assertInvoiceTransition(inv.status, "paid");
      const paid: Invoice = { ...inv, status: "paid", paidAt: this.d.timestamp(), paymentMethod: method };
      this.d.store.invoices.update(paid);
      this.log(actor, "invoice.paid", "invoice", id, `${inv.number} ${method}`);
      return paid;
    });
  }

  voidInvoice(actor: StaffUser, id: string, reason: string): Invoice {
    authorize(actor, "billing.manage");
    const why = reason.trim();
    if (why.length < 3) throw new DomainError("invalid_field", "Give a reason for voiding (at least 3 characters).", "reason");
    return this.tx(() => {
      const inv = this.mustInvoice(id);
      assertInvoiceTransition(inv.status, "void");
      const voided: Invoice = { ...inv, status: "void" };
      this.d.store.invoices.update(voided);
      this.log(actor, "invoice.void", "invoice", id, `${inv.number}: ${why.slice(0, 200)}`);
      return voided;
    });
  }

  private mustInvoice(id: string): Invoice {
    const i = this.d.store.invoices.get(id);
    if (!i) throw new DomainError("invoice_not_found", "Invoice not found.");
    return i;
  }

  // --- reminders -------------------------------------------------------------------------
  listReminders(actor: StaffUser): (Reminder & { patientName: string; when: string })[] {
    authorize(actor, "reminders.manage");
    return this.d.store.reminders.list().sort((a, b) => b.dueAt.localeCompare(a.dueAt)).map((r) => {
      const a = this.d.store.get(r.appointmentId);
      return { ...r, patientName: a?.patientName ?? "", when: a ? `${a.date} ${a.startMin}` : "" };
    });
  }

  private pendingReminders() {
    const settings = this.d.store.getSettings();
    if (!settings) return [];
    const now = this.d.now();
    const appts = this.d.store.listAppointments({ from: now.date, to: addDays(now.date, Math.ceil(settings.reminderLeadHours / 24) + 1) });
    const patients = new Map(this.d.store.patients.list().map((p) => [p.id, p]));
    const clinic = this.clinic();
    return dueReminders(settings, appts, patients, this.d.store.reminders.list(), now, {
      service: (sid) => clinic.services.find((s) => s.id === sid),
      practitioner: (pid) => clinic.practitioners.find((p) => p.id === pid),
    });
  }

  /** Creates reminders for upcoming appointments. Without a delivery provider they are marked "not sent". */
  generateReminders(actor: StaffUser): Reminder[] {
    authorize(actor, "reminders.manage");
    return this.tx(() => {
      const created = this.pendingReminders().map((r): Reminder => ({
        ...r, id: this.d.newId(), status: this.d.notifier ? "queued" : "not_sent_no_provider", updatedAt: this.d.timestamp(),
      }));
      for (const r of created) this.d.store.reminders.insert(r);
      this.log(actor, "reminders.generate", "reminder", "-", `${created.length} created${this.d.notifier ? "" : ", no provider configured"}`);
      return created;
    });
  }

  /** Delivers queued reminders through the configured notifier. */
  async dispatchReminders(actor: StaffUser): Promise<{ sent: number; failed: number }> {
    authorize(actor, "reminders.manage");
    const notifier = this.d.notifier;
    if (!notifier) throw new DomainError("no_provider", "No SMS or e-mail provider is configured.");
    let sent = 0, failed = 0;
    for (const r of this.d.store.reminders.list({ status: "queued" })) {
      try {
        await notifier.send(r);
        this.tx(() => this.d.store.reminders.update({ ...r, status: "sent", updatedAt: this.d.timestamp() }));
        sent++;
      } catch {
        failed++;
      }
    }
    this.tx(() => this.log(actor, "reminders.dispatch", "reminder", "-", `${sent} sent via ${notifier.name}, ${failed} failed`));
    return { sent, failed };
  }

  // --- reports & audit ------------------------------------------------------------------
  report(actor: StaffUser, from: ISODate, to: ISODate): Report {
    authorize(actor, "reports.read");
    return this.reportFor(actor, from, to);
  }

  private reportFor(actor: StaffUser, from: ISODate, to: ISODate): Report {
    parse(isoDate, from);
    parse(isoDate, to);
    if (daysBetween(from, to) < 0 || daysBetween(from, to) > 366) throw new DomainError("invalid_range", "Choose a range of up to one year.", "to");
    const own = scopedPractitioner(actor);
    const clinic = this.clinic();
    const appts = this.d.store.listAppointments({ from, to, ...(own ? { practitionerId: own } : {}) });
    const invoices = can(actor, "billing.manage") || can(actor, "reports.read") ? this.d.store.invoices.list() : [];
    const scoped = own ? { ...clinic, practitioners: clinic.practitioners.filter((p) => p.id === own) } : clinic;
    return buildReport(scoped, appts, invoices, from, to);
  }

  audit(actor: StaffUser, q: { limit?: number; actorId?: string; entity?: string } = {}): AuditEntry[] {
    authorize(actor, "audit.read");
    return this.d.store.listAudit({
      limit: Math.min(Math.max(1, q.limit ?? 200), 1000),
      ...(q.actorId ? { actorId: q.actorId } : {}), ...(q.entity ? { entity: q.entity } : {}),
    });
  }

  // --- settings, practitioners, services ------------------------------------------------------
  getSettings(actor: StaffUser): ClinicSettings {
    authorize(actor, "agenda.read");
    return this.d.store.getSettings()!;
  }

  updateSettings(actor: StaffUser, input: unknown): ClinicSettings {
    authorize(actor, "settings.manage");
    const v = parse(settingsInput, input);
    return this.tx(() => {
      const next = { ...this.d.store.getSettings()!, ...v };
      this.d.store.saveSettings(next);
      this.log(actor, "settings.update", "settings", "clinic");
      return next;
    });
  }

  savePractitioner(actor: StaffUser, input: unknown): Practitioner {
    authorize(actor, "settings.manage");
    const v = parse(practitionerInput, input);
    return this.tx(() => {
      const existing = v.id ? this.d.store.practitioners.get(v.id) : undefined;
      if (v.id && !existing) throw new DomainError("practitioner_not_found", "Practitioner not found.");
      const p: Practitioner = { id: existing?.id ?? this.d.newId(), name: v.name, title: v.title, hours: v.hours, active: v.active };
      if (existing) this.d.store.practitioners.update(p);
      else this.d.store.practitioners.insert(p);
      this.log(actor, existing ? "practitioner.update" : "practitioner.create", "practitioner", p.id, p.name);
      return p;
    });
  }

  saveService(actor: StaffUser, input: unknown): Service {
    authorize(actor, "settings.manage");
    const v = parse(serviceInput, input);
    return this.tx(() => {
      const existing = v.id ? this.d.store.services.get(v.id) : undefined;
      if (v.id && !existing) throw new DomainError("service_not_found", "Service not found.");
      for (const pid of v.practitionerIds) {
        if (!this.d.store.practitioners.get(pid)) throw new DomainError("practitioner_not_found", "Unknown practitioner.", "practitionerIds");
      }
      const { id: _given, ...fields } = v;
      void _given;
      const row: Service = { ...fields, id: existing?.id ?? this.d.newId() };
      if (existing) this.d.store.services.update(row);
      else this.d.store.services.insert(row);
      this.log(actor, existing ? "service.update" : "service.create", "service", row.id, row.name);
      return row;
    });
  }

  // --- staff & profile ------------------------------------------------------------------
  listStaff(actor: StaffUser): StaffUser[] {
    authorize(actor, "staff.manage");
    return this.d.store.staff.list().map(publicStaff).sort((a, b) => a.name.localeCompare(b.name));
  }

  createStaff(actor: StaffUser, input: unknown): StaffUser {
    authorize(actor, "staff.manage");
    const v = parse(staffInput, input);
    return this.tx(() => {
      if (this.d.store.staff.list({ email: v.email }).length) throw new DomainError("email_taken", "This e-mail already has an account.", "email");
      this.assertPractitionerLink(v.role, v.practitionerId);
      const rec: StaffRecord = {
        id: this.d.newId(), email: v.email, name: v.name, role: v.role, active: true,
        ...(v.role === "practitioner" && v.practitionerId ? { practitionerId: v.practitionerId } : {}),
        passwordHash: this.d.hashPassword(v.password),
      };
      this.d.store.staff.insert(rec);
      this.log(actor, "staff.create", "staff", rec.id, `${rec.email} as ${rec.role}`);
      return publicStaff(rec);
    });
  }

  updateStaff(actor: StaffUser, id: string, input: unknown): StaffUser {
    authorize(actor, "staff.manage");
    const v = parse(staffUpdate, input);
    return this.tx(() => {
      const rec = this.d.store.staff.get(id);
      if (!rec) throw new DomainError("staff_not_found", "Staff member not found.");
      if (id === actor.id && (!v.active || v.role !== "admin")) {
        throw new DomainError("self_lockout", "You cannot remove your own administrator access.");
      }
      this.assertPractitionerLink(v.role, v.practitionerId);
      const next: StaffRecord = { ...rec, name: v.name, role: v.role, active: v.active };
      if (v.role === "practitioner" && v.practitionerId) next.practitionerId = v.practitionerId;
      else delete next.practitionerId;
      const admins = this.d.store.staff.list().filter((s) => s.role === "admin" && s.active !== false && s.id !== id);
      if (admins.length === 0 && (next.role !== "admin" || !next.active)) {
        throw new DomainError("last_admin", "The clinic needs at least one active administrator.");
      }
      this.d.store.staff.update(next);
      this.log(actor, "staff.update", "staff", id, `${next.role}${next.active ? "" : ", deactivated"}`);
      return publicStaff(next);
    });
  }

  private assertPractitionerLink(role: string, practitionerId?: string): void {
    if (role === "practitioner" && (!practitionerId || !this.d.store.practitioners.get(practitionerId))) {
      throw new DomainError("practitioner_not_found", "Link an existing practitioner profile.", "practitionerId");
    }
  }

  updateProfile(actor: StaffUser, input: { name: unknown }): StaffUser {
    authorize(actor, "agenda.read");
    const { name } = parse(staffUpdate.pick({ name: true }), input);
    return this.tx(() => {
      const rec = this.d.store.staff.get(actor.id)!;
      this.d.store.staff.update({ ...rec, name });
      this.log(actor, "profile.update", "staff", actor.id);
      return publicStaff({ ...rec, name });
    });
  }

  changePassword(actor: StaffUser, current: string, next: unknown): void {
    authorize(actor, "agenda.read");
    const pw = parse(passwordSchema, next);
    this.tx(() => {
      const rec = this.d.store.staff.get(actor.id)!;
      if (!this.d.verifyPassword(current, rec.passwordHash)) throw new DomainError("invalid_credentials", "The current password is incorrect.", "current");
      this.d.store.staff.update({ ...rec, passwordHash: this.d.hashPassword(pw) });
      this.log(actor, "profile.password", "staff", actor.id);
    });
  }

  /** For permission-aware UIs: what the signed-in user may do. */
  static permissions(actor: StaffUser): Permission[] {
    const all: Permission[] = [
      "agenda.read", "appointments.manage", "appointments.outcome", "patients.read", "patients.manage", "notes.read", "notes.write",
      "billing.manage", "reminders.manage", "reports.read", "audit.read", "staff.manage", "settings.manage",
    ];
    return all.filter((p) => can(actor, p));
  }
}

