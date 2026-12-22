// Storage contract for ClinicFlow v2. Two implementations:
//  - server/db.ts: SQLite with versioned migrations (the real API);
//  - src/data/memoryClinicStore.ts: in memory, saved to localStorage (the browser demo and the tests).
import type {
  Appointment, AuditEntry, ClinicalNote, ClinicSettings, Invoice, ISODate, Patient, Practitioner, Reminder, Service, StaffUser,
} from "../domain/types.ts";
import type { AppointmentStore } from "./service.ts";

/** A simple collection. `where` matches on equality of the given fields. */
export interface Table<T extends { id: string }> {
  list(where?: Partial<T>): T[];
  get(id: string): T | undefined;
  insert(row: T): void;
  update(row: T): void;
}

export interface StaffRecord extends StaffUser {
  /** scrypt hash on the server; a demo-only marker in the browser demo. Never sent to clients. */
  passwordHash: string;
}

export interface AppointmentQuery {
  from?: ISODate;
  to?: ISODate;
  patientId?: string;
  practitionerId?: string;
}

export interface ClinicStore extends AppointmentStore {
  listAppointments(q: AppointmentQuery): Appointment[];
  updateAppointment(a: Appointment): void;
  patients: Table<Patient>;
  notes: Table<ClinicalNote>;
  invoices: Table<Invoice>;
  reminders: Table<Reminder>;
  practitioners: Table<Practitioner>;
  services: Table<Service>;
  staff: Table<StaffRecord>;
  /** Append-only. Newest first, at most `limit` rows. */
  appendAudit(e: AuditEntry): void;
  listAudit(q: { limit: number; actorId?: string; entity?: string }): AuditEntry[];
  getSettings(): ClinicSettings | undefined;
  saveSettings(s: ClinicSettings): void;
}
