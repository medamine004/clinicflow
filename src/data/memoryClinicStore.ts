import type {
  Appointment, AuditEntry, ClinicalNote, ClinicSettings, Invoice, ISODate, Patient, Practitioner, Reminder, Service,
} from "../domain/types.ts";
import type { AppointmentQuery, ClinicStore, StaffRecord, Table } from "./store.ts";

/** Everything the demo keeps, as one JSON-serialisable object. */
export interface ClinicSnapshot {
  version: 2;
  settings: ClinicSettings | null;
  appointments: Appointment[];
  patients: Patient[];
  notes: ClinicalNote[];
  invoices: Invoice[];
  reminders: Reminder[];
  practitioners: Practitioner[];
  services: Service[];
  staff: StaffRecord[];
  audit: AuditEntry[];
}

export function emptySnapshot(): ClinicSnapshot {
  return {
    version: 2, settings: null, appointments: [], patients: [], notes: [], invoices: [], reminders: [],
    practitioners: [], services: [], staff: [], audit: [],
  };
}

const clone = <T>(v: T): T => structuredClone(v);

class ArrayTable<T extends { id: string }> implements Table<T> {
  private readonly rows: () => T[];
  constructor(rows: () => T[]) {
    this.rows = rows;
  }
  list(where?: Partial<T>): T[] {
    const keys = where ? (Object.keys(where) as (keyof T)[]).filter((k) => where[k] !== undefined) : [];
    return this.rows().filter((r) => keys.every((k) => r[k] === where![k])).map(clone);
  }
  get(id: string): T | undefined {
    const r = this.rows().find((x) => x.id === id);
    return r ? clone(r) : undefined;
  }
  insert(row: T): void {
    if (this.rows().some((x) => x.id === row.id)) throw new Error(`Duplicate id ${row.id}`);
    this.rows().push(clone(row));
  }
  update(row: T): void {
    const list = this.rows();
    const i = list.findIndex((x) => x.id === row.id);
    if (i < 0) throw new Error(`Unknown id ${row.id}`);
    list[i] = clone(row);
  }
}

/**
 * In-memory ClinicStore. JavaScript runs one task at a time, so a transaction is a
 * snapshot taken before and restored on error; `persist` runs after each successful one.
 */
export class MemoryClinicStore implements ClinicStore {
  private data: ClinicSnapshot;
  private readonly persist: ((s: ClinicSnapshot) => void) | undefined;
  private depth = 0;

  readonly patients = new ArrayTable<Patient>(() => this.data.patients);
  readonly notes = new ArrayTable<ClinicalNote>(() => this.data.notes);
  readonly invoices = new ArrayTable<Invoice>(() => this.data.invoices);
  readonly reminders = new ArrayTable<Reminder>(() => this.data.reminders);
  readonly practitioners = new ArrayTable<Practitioner>(() => this.data.practitioners);
  readonly services = new ArrayTable<Service>(() => this.data.services);
  readonly staff = new ArrayTable<StaffRecord>(() => this.data.staff);

  constructor(initial: ClinicSnapshot = emptySnapshot(), persist?: (s: ClinicSnapshot) => void) {
    this.data = clone(initial);
    this.persist = persist;
  }

  snapshot(): ClinicSnapshot {
    return clone(this.data);
  }

  // appointments -------------------------------------------------------------
  listByDate(date: ISODate): Appointment[] {
    return this.data.appointments.filter((a) => a.date === date).map(clone);
  }
  listAppointments(q: AppointmentQuery): Appointment[] {
    return this.data.appointments
      .filter((a) => (!q.from || a.date >= q.from) && (!q.to || a.date <= q.to)
        && (!q.patientId || a.patientId === q.patientId) && (!q.practitionerId || a.practitionerId === q.practitionerId))
      .map(clone);
  }
  get(id: string): Appointment | undefined {
    const a = this.data.appointments.find((x) => x.id === id);
    return a ? clone(a) : undefined;
  }
  insert(a: Appointment): void {
    if (this.data.appointments.some((x) => x.id === a.id)) throw new Error(`Duplicate id ${a.id}`);
    this.data.appointments.push(clone(a));
  }
  setStatus(id: string, status: Appointment["status"]): void {
    const a = this.data.appointments.find((x) => x.id === id);
    if (!a) throw new Error(`Unknown id ${id}`);
    a.status = status;
  }
  updateAppointment(a: Appointment): void {
    const i = this.data.appointments.findIndex((x) => x.id === a.id);
    if (i < 0) throw new Error(`Unknown id ${a.id}`);
    this.data.appointments[i] = clone(a);
  }

  // audit & settings -----------------------------------------------------------
  appendAudit(e: AuditEntry): void {
    this.data.audit.push(clone(e));
  }
  listAudit(q: { limit: number; actorId?: string; entity?: string }): AuditEntry[] {
    const out: AuditEntry[] = [];
    for (let i = this.data.audit.length - 1; i >= 0 && out.length < q.limit; i--) {
      const e = this.data.audit[i]!;
      if ((!q.actorId || e.actorId === q.actorId) && (!q.entity || e.entity === q.entity)) out.push(clone(e));
    }
    return out;
  }
  getSettings(): ClinicSettings | undefined {
    return this.data.settings ? clone(this.data.settings) : undefined;
  }
  saveSettings(s: ClinicSettings): void {
    this.data.settings = clone(s);
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    const before = clone(this.data);
    this.depth++;
    try {
      const result = fn();
      this.depth--;
      this.persist?.(this.data);
      return result;
    } catch (e) {
      this.depth--;
      this.data = before;
      throw e;
    }
  }
}
