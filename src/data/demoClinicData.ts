// Fictional data for the browser demo: a clinic with five weeks of history and one week ahead.
// Every name, phone number and note is invented. Generation is deterministic for a given "today".
import { linesFor, nextInvoiceNumber, total } from "../domain/billing.ts";
import { availableSlots } from "../domain/scheduling.ts";
import { demoClinic } from "../domain/seed.ts";
import { addDays } from "../domain/time.ts";
import type { Appointment, ClinicalNote, Invoice, Now, Patient } from "../domain/types.ts";
import { DEFAULT_SETTINGS } from "./clinicService.ts";
import { emptySnapshot } from "./memoryClinicStore.ts";
import type { ClinicSnapshot } from "./memoryClinicStore.ts";
import type { StaffRecord } from "./store.ts";

/** Demo-only password marker. The real API stores scrypt hashes (server/auth.ts). */
export const demoHash = (pw: string) => `demo$${pw}`;
export const demoVerify = (pw: string, hash: string) => hash === demoHash(pw);

export const DEMO_ACCOUNTS = [
  { role: "admin", email: "admin@demo.clinicflow.test", password: "demo-admin-2026", name: "Nadia Karoui", label: "Administrator" },
  { role: "reception", email: "reception@demo.clinicflow.test", password: "demo-reception-2026", name: "Sami Belhaj", label: "Reception" },
  { role: "practitioner", email: "sara@demo.clinicflow.test", password: "demo-doctor-2026", name: "Dr. Sara Haddad", label: "Practitioner (Dr. Sara Haddad)", practitionerId: "p-sara" },
] as const;

const FIRST = ["Amira", "Karim", "Nour", "Yassine", "Salma", "Omar", "Leila", "Hedi", "Rim", "Walid", "Ines", "Mehdi", "Sonia", "Bilel", "Asma", "Fares", "Mariem", "Anis", "Dorra", "Khalil", "Emna", "Skander", "Olfa", "Tarek"];
const LAST = ["Ben Salah", "Trabelsi", "Gharbi", "Jaziri", "Bouaziz", "Chaabane", "Mejri", "Sassi", "Khelifi", "Hammami", "Ayari", "Dridi"];

const NOTES: Record<string, string[]> = {
  "s-consult": ["Seasonal cold, no fever. Rest and fluids; review if symptoms last beyond 10 days.", "Mild lower-back pain after lifting. Advised stretching; physiotherapy referral offered.", "Blood pressure 128/82. Lifestyle advice given; recheck in 3 months."],
  "s-checkup": ["Annual review: weight stable, BP 122/78. Routine bloods requested.", "Check-up unremarkable. Vaccination record up to date."],
  "s-derm": ["Mild eczema on both forearms. Emollient twice daily; review in 6 weeks.", "Benign-looking naevus on the back photographed for comparison at next visit."],
  "s-physio": ["Knee rehabilitation week 3: range of motion improved. Continue home exercises.", "Shoulder mobility exercises; pain 3/10 down from 5/10."],
  "s-followup": ["Follow-up: symptoms resolved. No further action.", "Follow-up: treatment tolerated well; continue for 4 more weeks."],
};

/** Small deterministic PRNG so the demo looks the same on every reload of the same day. */
function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildDemoSnapshot(today: Now): ClinicSnapshot {
  const rand = rng(Number(today.date.replace(/-/g, "")));
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const snap = emptySnapshot();
  const { practitioners, services, ...rest } = demoClinic;
  snap.settings = { ...DEFAULT_SETTINGS, ...rest };
  snap.practitioners = practitioners.map((p) => ({ ...p, active: true }));
  snap.services = services.map((s) => ({ ...s, active: true }));

  const staff: StaffRecord[] = DEMO_ACCOUNTS.map((a, i) => ({
    id: `staff-${i + 1}`, email: a.email, name: a.name, role: a.role, active: true, passwordHash: demoHash(a.password),
    ...("practitionerId" in a ? { practitionerId: a.practitionerId } : {}),
  }));
  staff.push(
    { id: "staff-4", email: "youssef@demo.clinicflow.test", name: "Dr. Youssef Mansour", role: "practitioner", practitionerId: "p-youssef", active: true, passwordHash: demoHash("demo-doctor-2026") },
    { id: "staff-5", email: "lina@demo.clinicflow.test", name: "Lina Ferjani", role: "practitioner", practitionerId: "p-lina", active: true, passwordHash: demoHash("demo-doctor-2026") },
  );
  snap.staff = staff;
  const authorFor = (pid: string) => staff.find((s) => s.practitionerId === pid)?.id ?? "staff-1";

  const created = `${addDays(today.date, -60)}T08:00:00.000Z`;
  const patients: Patient[] = [];
  for (let i = 0; i < 36; i++) {
    const fullName = `${FIRST[i % FIRST.length]} ${LAST[(i * 5 + Math.floor(i / FIRST.length)) % LAST.length]}`;
    if (patients.some((p) => p.fullName === fullName)) continue;
    const year = 1950 + Math.floor(rand() * 60);
    patients.push({
      id: `pat-${i + 1}`, fullName,
      phone: `+216 20 000 ${String(100 + i).padStart(3, "0")}`,
      email: i % 3 === 0 ? `${FIRST[i % FIRST.length]!.toLowerCase()}@example.com` : "",
      birthDate: `${year}-${String(1 + Math.floor(rand() * 12)).padStart(2, "0")}-${String(1 + Math.floor(rand() * 28)).padStart(2, "0")}`,
      consentReminders: rand() < 0.75, createdAt: created,
    });
  }
  snap.patients = patients;

  const clinic = { ...snap.settings, practitioners: snap.practitioners, services: snap.services };
  const appts: Appointment[] = [];
  let n = 0;
  for (let day = -34; day <= 6; day++) {
    const date = addDays(today.date, day);
    const startOfDay: Now = { date, minute: -clinic.minLeadMin };
    for (const service of [...clinic.services].sort(() => rand() - 0.5)) {
      for (const slot of availableSlots(clinic, appts, service.id, date, startOfDay)) {
        if (rand() > (day < 0 ? 0.22 : 0.16)) continue;
        if (appts.some((a) => a.date === date && a.practitionerId === slot.practitionerId && a.startMin < slot.endMin && slot.startMin < a.endMin)) continue;
        const p = pick(patients);
        n++;
        const past = day < 0 || (day === 0 && slot.endMin <= today.minute);
        const r = rand();
        const status: Appointment["status"] = past ? (r < 0.08 ? "no_show" : r < 0.16 ? "cancelled" : "completed") : r < 0.07 ? "cancelled" : "booked";
        appts.push({
          id: `demo-${n}`, serviceId: service.id, practitionerId: slot.practitionerId, date, startMin: slot.startMin, endMin: slot.endMin,
          patientName: p.fullName, patientPhone: p.phone, patientEmail: p.email, note: "", status,
          createdAt: `${addDays(date, -3)}T09:00:00.000Z`, cancelCode: `DEMO${n}`, patientId: p.id,
        });
      }
    }
  }
  snap.appointments = appts;

  const invoices: Invoice[] = [];
  const notes: ClinicalNote[] = [];
  for (const a of appts.filter((x) => x.status === "completed").sort((x, y) => x.date.localeCompare(y.date) || x.startMin - y.startMin)) {
    const svc = clinic.services.find((s) => s.id === a.serviceId)!;
    if (rand() < 0.45) {
      notes.push({ id: `note-${notes.length + 1}`, patientId: a.patientId!, practitionerId: a.practitionerId, authorId: authorFor(a.practitionerId), text: pick(NOTES[a.serviceId] ?? ["Visit completed."]), createdAt: `${a.date}T${String(Math.floor(a.endMin / 60)).padStart(2, "0")}:00:00.000Z` });
    }
    if (a.date === today.date && rand() < 0.5) continue; // some of today's visits are not billed yet
    if (rand() < 0.06) continue; // a few older visits were never billed
    const lines = linesFor(a, svc);
    const oldEnough = a.date <= addDays(today.date, -3);
    const paid = oldEnough ? rand() < 0.9 : rand() < 0.5;
    const paidOn = addDays(a.date, Math.floor(rand() * 3));
    invoices.push({
      id: `inv-${invoices.length + 1}`, number: nextInvoiceNumber(clinic.invoicePrefix, Number(a.date.slice(0, 4)), invoices),
      appointmentId: a.id, patientId: a.patientId!, lines, totalCents: total(lines), status: paid ? "paid" : "issued",
      issuedAt: `${a.date}T17:00:00.000Z`, paidAt: paid ? `${paidOn <= today.date ? paidOn : today.date}T10:00:00.000Z` : null,
      paymentMethod: paid ? pick(["cash", "card", "card", "insurance"]) : null,
    });
  }
  snap.invoices = invoices;
  snap.notes = notes;
  snap.audit = [{
    id: "audit-seed", at: `${today.date}T07:00:00.000Z`, actorId: "system", actorName: "Demo generator", action: "demo.seed",
    entity: "clinic", entityId: "demo", detail: `${patients.length} fictional patients, ${appts.length} appointments, ${invoices.length} invoices`,
  }];
  return snap;
}
