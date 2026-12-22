// ClinicFlow v2 service: roles, privacy, billing, reminders, reports, audit.
import { describe, expect, it } from "vitest";
import { demoClinic } from "../domain/seed.ts";
import { DomainError } from "../domain/types.ts";
import type { Now, Reminder, StaffUser } from "../domain/types.ts";
import { ClinicService } from "./clinicService.ts";
import type { Notifier } from "./clinicService.ts";
import { demoHash, demoVerify } from "./demoClinicData.ts";
import { MemoryClinicStore } from "./memoryClinicStore.ts";

const MONDAY = "2027-01-04";
const pw = "long-enough-password";

function setup(opts: { notifier?: Notifier } = {}) {
  const clock: { now: Now } = { now: { date: "2027-01-01", minute: 600 } };
  let n = 0;
  const store = new MemoryClinicStore();
  ClinicService.seed(store, demoClinic);
  const svc = new ClinicService({
    store, now: () => clock.now, newId: () => `id-${++n}`, newCode: () => `code-${n}`, timestamp: () => `${clock.now.date}T10:00:00.000Z`,
    hashPassword: demoHash, verifyPassword: demoVerify, ...opts,
  });
  const mk = (id: string, role: StaffUser["role"], practitionerId?: string) => {
    store.transaction(() => store.staff.insert({ id, email: `${id}@t.test`, name: `${id} user`, role, active: true, passwordHash: demoHash(pw), ...(practitionerId ? { practitionerId } : {}) }));
    return svc.currentUser(id)!;
  };
  const admin = mk("admin", "admin");
  const reception = mk("reception", "reception");
  const sara = mk("sara", "practitioner", "p-sara");
  const youssef = mk("youssef", "practitioner", "p-youssef");
  return { svc, store, clock, admin, reception, sara, youssef };
}

const book = (svc: ClinicService, over: Record<string, unknown> = {}) => svc.booking.book({
  serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540, patientName: "Amira Ben Salah", patientPhone: "+216 20 123 456", patientEmail: "", ...over,
}).appointment;

function code(fn: () => unknown): string {
  try { fn(); } catch (e) { if (e instanceof DomainError) return e.code; throw e; }
  return "no error";
}

describe("patients from bookings", () => {
  it("creates one record per person and links repeat bookings to it", () => {
    const { svc, reception } = setup();
    const a = book(svc);
    const b = book(svc, { startMin: 600, patientPhone: "+21620123456" });
    const c = book(svc, { startMin: 660, patientName: "Karim Trabelsi", patientPhone: "+216 20 123 456" });
    expect(a.patientId).toBe(b.patientId);
    expect(c.patientId).not.toBe(a.patientId); // same phone, different person (family phone)
    expect(svc.listPatients(reception).map((p) => p.fullName)).toEqual(["Amira Ben Salah", "Karim Trabelsi"]);
  });
});

describe("roles and permissions", () => {
  it("lets reception bill but not read clinical notes or manage staff", () => {
    const { svc, reception, sara, clock } = setup();
    const a = book(svc);
    clock.now = { date: MONDAY, minute: 600 };
    svc.setStatus(sara, a.id, "completed");
    svc.addNote(sara, a.patientId!, { text: "Blood pressure normal." });
    const rec = svc.getPatient(reception, a.patientId!);
    expect(rec.notes).toBeNull();
    expect(rec.invoices).toEqual([]);
    expect(svc.createInvoice(reception, a.id).number).toBe("CF-2027-0001");
    expect(code(() => svc.addNote(reception, a.patientId!, { text: "x note" }))).toBe("forbidden");
    expect(code(() => svc.listStaff(reception))).toBe("forbidden");
    expect(code(() => svc.audit(reception))).toBe("forbidden");
  });

  it("lets practitioners read notes but not billing, and only for their own patients", () => {
    const { svc, sara, youssef, clock } = setup();
    const a = book(svc);
    clock.now = { date: MONDAY, minute: 600 };
    svc.addNote(sara, a.patientId!, { text: "Seasonal cold, rest." });
    const rec = svc.getPatient(sara, a.patientId!);
    expect(rec.notes?.map((n) => n.text)).toEqual(["Seasonal cold, rest."]);
    expect(rec.invoices).toBeNull();
    expect(code(() => svc.getPatient(youssef, a.patientId!))).toBe("forbidden");
    expect(code(() => svc.setStatus(youssef, a.id, "completed"))).toBe("forbidden");
    expect(svc.listPatients(youssef)).toEqual([]);
    expect(code(() => svc.listInvoices(sara))).toBe("forbidden");
  });

  it("hides notes from administrators too", () => {
    const { svc, admin, sara } = setup();
    const a = book(svc);
    svc.addNote(sara, a.patientId!, { text: "Private clinical note." });
    expect(svc.getPatient(admin, a.patientId!).notes).toBeNull();
  });

  it("applies role changes and deactivation immediately", () => {
    const { svc, admin, reception } = setup();
    svc.updateStaff(admin, reception.id, { name: reception.name, role: "reception", active: false });
    expect(svc.currentUser(reception.id)).toBeNull();
    expect(svc.authenticate(reception.email, pw)).toBeNull();
  });
});

describe("audit log", () => {
  it("records writes and record access, newest first", () => {
    const { svc, admin, reception, sara } = setup();
    const a = book(svc);
    svc.getPatient(reception, a.patientId!);
    svc.getPatient(sara, a.patientId!);
    svc.updatePatient(reception, a.patientId!, { fullName: "Amira Ben Salah", phone: "+216 20 123 456", consentReminders: true });
    const log = svc.audit(admin);
    expect(log.map((e) => e.action)).toEqual(["patient.update", "patient.view_with_notes", "patient.view"]);
    expect(log[0]).toMatchObject({ actorId: "reception", detail: "consentReminders" });
  });

  it("writes nothing when the action fails", () => {
    const { svc, admin, reception } = setup();
    expect(code(() => svc.createPatient(reception, { fullName: "A", phone: "" }))).toBe("invalid_field");
    expect(svc.audit(admin)).toEqual([]);
  });
});

describe("validation", () => {
  it("names the invalid field", () => {
    const { svc, reception } = setup();
    try {
      svc.createPatient(reception, { fullName: "Salma Bouaziz", phone: "12" });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: "invalid_field", field: "phone" });
    }
  });

  it("rejects a duplicate patient", () => {
    const { svc, reception } = setup();
    svc.createPatient(reception, { fullName: "Salma Bouaziz", phone: "+216 20 555 111" });
    expect(code(() => svc.createPatient(reception, { fullName: "salma  bouaziz", phone: "+21620555111" }))).toBe("patient_exists");
  });
});

describe("billing", () => {
  it("bills completed visits once, numbers invoices without gaps and follows the status rules", () => {
    const { svc, reception, clock } = setup();
    const a = book(svc);
    const b = book(svc, { startMin: 600 });
    expect(code(() => svc.createInvoice(reception, a.id))).toBe("not_billable");
    clock.now = { date: MONDAY, minute: 720 };
    svc.setStatus(reception, a.id, "completed");
    svc.setStatus(reception, b.id, "completed");
    expect(svc.billable(reception).map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    const i1 = svc.createInvoice(reception, a.id);
    expect(i1).toMatchObject({ number: "CF-2027-0001", totalCents: 5000, status: "issued" });
    expect(code(() => svc.createInvoice(reception, a.id))).toBe("already_invoiced");
    expect(svc.createInvoice(reception, b.id).number).toBe("CF-2027-0002");
    expect(svc.markPaid(reception, i1.id, "card")).toMatchObject({ status: "paid", paymentMethod: "card" });
    expect(code(() => svc.voidInvoice(reception, i1.id, "mistake"))).toBe("invalid_transition");
    expect(code(() => svc.markPaid(reception, i1.id, "bitcoin"))).toBe("invalid_field");
  });

  it("allows a voided invoice to be replaced", () => {
    const { svc, reception, clock } = setup();
    const a = book(svc);
    clock.now = { date: MONDAY, minute: 720 };
    svc.setStatus(reception, a.id, "completed");
    const i1 = svc.createInvoice(reception, a.id);
    svc.voidInvoice(reception, i1.id, "Wrong service");
    expect(svc.createInvoice(reception, a.id).number).toBe("CF-2027-0002");
  });
});

describe("reminders", () => {
  it("only reminds consenting patients, and records that nothing was sent without a provider", () => {
    const { svc, reception, clock } = setup();
    const a = book(svc);
    book(svc, { startMin: 600, patientName: "Karim Trabelsi", patientPhone: "+216 20 999 999" });
    svc.updatePatient(reception, a.patientId!, { fullName: "Amira Ben Salah", phone: "+216 20 123 456", consentReminders: true });
    clock.now = { date: "2027-01-03", minute: 720 }; // Sunday noon: Monday 09:00 is 21 h away
    const r = svc.generateReminders(reception);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ channel: "sms", to: "+216 20 123 456", status: "not_sent_no_provider" });
    expect(svc.generateReminders(reception)).toHaveLength(0); // never twice
  });

  it("delivers queued reminders through a configured provider", async () => {
    const sent: Reminder[] = [];
    const { svc, reception, clock } = setup({ notifier: { name: "test", send: async (r) => { sent.push(r); } } });
    const a = book(svc);
    svc.updatePatient(reception, a.patientId!, { fullName: "Amira Ben Salah", phone: "+216 20 123 456", consentReminders: true });
    clock.now = { date: "2027-01-03", minute: 720 };
    expect(svc.generateReminders(reception)[0]!.status).toBe("queued");
    expect(await svc.dispatchReminders(reception)).toEqual({ sent: 1, failed: 0 });
    expect(sent[0]!.body).toContain("General consultation".toLowerCase());
    expect(svc.listReminders(reception)[0]!.status).toBe("sent");
  });
});

describe("scheduling by staff", () => {
  it("reschedules into a free slot and refuses a taken one", () => {
    const { svc, reception } = setup();
    const a = book(svc);
    book(svc, { startMin: 600, patientName: "Karim Trabelsi" });
    expect(code(() => svc.reschedule(reception, a.id, { date: MONDAY, startMin: 600, practitionerId: "p-sara" }))).toBe("slot_unavailable");
    expect(svc.reschedule(reception, a.id, { date: MONDAY, startMin: 660, practitionerId: "p-sara" })).toMatchObject({ startMin: 660, endMin: 680 });
  });

  it("books an existing patient record", () => {
    const { svc, reception } = setup();
    const p = svc.createPatient(reception, { fullName: "Leila Mejri", email: "leila@example.com" });
    const a = svc.staffBook(reception, { serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540, patientName: "", patientPhone: "", patientEmail: "", patientId: p.id });
    expect(a).toMatchObject({ patientId: p.id, patientName: "Leila Mejri" });
  });

  it("stops offering slots for an inactive practitioner", () => {
    const { svc, admin } = setup();
    expect(svc.booking.slots("s-consult", MONDAY).length).toBeGreaterThan(0);
    const sara = svc.clinic().practitioners.find((p) => p.id === "p-sara")!;
    svc.savePractitioner(admin, { ...sara, active: false });
    expect(svc.booking.slots("s-consult", MONDAY)).toEqual([]);
  });
});

describe("staff administration", () => {
  it("keeps at least one active administrator and stops self-lockout", () => {
    const { svc, admin } = setup();
    expect(code(() => svc.updateStaff(admin, admin.id, { name: admin.name, role: "reception", active: true }))).toBe("self_lockout");
    const other = svc.createStaff(admin, { email: "second@t.test", name: "Second Admin", role: "admin", password: pw });
    expect(code(() => svc.createStaff(admin, { email: "SECOND@t.test", name: "Copy User", role: "admin", password: pw }))).toBe("email_taken");
    expect(code(() => svc.createStaff(admin, { email: "x@t.test", name: "Short Pw", role: "admin", password: "short" }))).toBe("invalid_field");
    svc.updateStaff(admin, other.id, { name: other.name, role: "reception", active: true });
  });

  it("changes a password only with the current one", () => {
    const { svc, reception } = setup();
    expect(code(() => svc.changePassword(reception, "wrong", "another-long-password"))).toBe("invalid_credentials");
    svc.changePassword(reception, pw, "another-long-password");
    expect(svc.authenticate(reception.email, "another-long-password")?.id).toBe(reception.id);
  });
});

describe("reports", () => {
  it("counts attendance, revenue and utilisation", () => {
    const { svc, reception, admin, clock } = setup();
    const a = book(svc);
    const b = book(svc, { startMin: 600, patientName: "Karim Trabelsi" });
    clock.now = { date: MONDAY, minute: 720 };
    svc.setStatus(reception, a.id, "completed");
    svc.setStatus(reception, b.id, "no_show");
    svc.markPaid(reception, svc.createInvoice(reception, a.id).id, "cash");
    const r = svc.report(admin, MONDAY, MONDAY);
    expect(r.totals).toMatchObject({ completed: 1, noShow: 1, revenueCents: 5000 });
    expect(r.attendanceRate).toBe(0.5);
    const sara = r.byPractitioner.find((p) => p.practitionerId === "p-sara")!;
    expect(sara).toMatchObject({ bookedMinutes: 20, capacityMinutes: 420 });
  });
});
