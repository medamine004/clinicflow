// SQLite persistence using Node's built-in driver (node:sqlite), so the API needs no native add-ons.
// The schema is versioned with PRAGMA user_version; migrations run in order at start-up.
import { DatabaseSync } from "node:sqlite";
import type {
  Appointment, AuditEntry, ClinicalNote, ClinicSettings, Invoice, ISODate, Patient, Practitioner, Reminder, Role, Service, StaffUser,
} from "../src/domain/types.ts";
import type { AppointmentQuery, ClinicStore, StaffRecord, Table } from "../src/data/store.ts";

/** Each entry upgrades the schema by one version. Never edit a released migration: add a new one. */
export const MIGRATIONS: { version: number; name: string; sql: string; foreignKeysOff?: boolean }[] = [
  {
    version: 1,
    name: "v1 appointments, staff, sessions",
    sql: `
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,
  practitioner_id TEXT NOT NULL,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL CHECK (start_min >= 0 AND start_min < 1440),
  end_min INTEGER NOT NULL CHECK (end_min > start_min AND end_min <= 1440),
  patient_name TEXT NOT NULL,
  patient_phone TEXT NOT NULL,
  patient_email TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('booked','cancelled','completed','no_show')),
  created_at TEXT NOT NULL,
  cancel_code TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appt_day ON appointments (date, practitioner_id);
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','reception')),
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);`,
  },
  {
    version: 2,
    name: "v2 patients, clinical notes, billing, reminders, configuration, roles, audit",
    foreignKeysOff: true,
    sql: `
CREATE TABLE patients (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  consent_reminders INTEGER NOT NULL CHECK (consent_reminders IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_patients_name ON patients (full_name);
ALTER TABLE appointments ADD COLUMN patient_id TEXT REFERENCES patients(id);
CREATE INDEX idx_appt_patient ON appointments (patient_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  practitioner_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notes_patient ON notes (patient_id);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  appointment_id TEXT NOT NULL REFERENCES appointments(id),
  patient_id TEXT NOT NULL REFERENCES patients(id),
  lines TEXT NOT NULL,
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('issued','paid','void')),
  issued_at TEXT NOT NULL,
  paid_at TEXT,
  payment_method TEXT
);
-- At most one non-void invoice per visit, enforced by the database as well as the service.
CREATE UNIQUE INDEX idx_invoice_one_active ON invoices (appointment_id) WHERE status <> 'void';

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL REFERENCES appointments(id),
  channel TEXT NOT NULL CHECK (channel IN ('sms','email')),
  "to" TEXT NOT NULL,
  due_at TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','not_sent_no_provider','sent','cancelled')),
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_reminders_appt ON reminders (appointment_id);

CREATE TABLE practitioners (id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, hours TEXT NOT NULL, active INTEGER NOT NULL);
CREATE TABLE services (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, duration_min INTEGER NOT NULL, price_cents INTEGER NOT NULL,
  practitioner_ids TEXT NOT NULL, active INTEGER NOT NULL
);
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);

CREATE TABLE audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  detail TEXT NOT NULL
);
CREATE INDEX idx_audit_actor ON audit (actor_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

-- SQLite cannot change a CHECK constraint in place: rebuild staff with the practitioner role.
CREATE TABLE staff_v2 (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','reception','practitioner')),
  practitioner_id TEXT REFERENCES practitioners(id),
  active INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT NOT NULL
);
INSERT INTO staff_v2 (id, email, name, role, password_hash) SELECT id, email, name, role, password_hash FROM staff;
DROP TABLE staff;
ALTER TABLE staff_v2 RENAME TO staff;`,
  },
];

type Value = string | number | null;
type Row = Record<string, Value>;

type Kind = "text" | "int" | "bool" | "json" | "nullable" | "optional";
interface Col<T> { key: keyof T & string; col: string; kind?: Kind }

/** Maps one entity to one table, column by column. */
class SqlTable<T extends { id: string }> implements Table<T> {
  private readonly db: DatabaseSync;
  private readonly table: string;
  private readonly cols: Col<T>[];
  constructor(db: DatabaseSync, table: string, cols: Col<T>[]) {
    this.db = db;
    this.table = table;
    this.cols = cols;
  }

  private q(name: string): string {
    return `"${name}"`;
  }

  private toRow(v: T): Value[] {
    return this.cols.map(({ key, kind }) => {
      const x = v[key] as unknown;
      if (kind === "json") return JSON.stringify(x);
      if (kind === "bool") return x === false ? 0 : 1;
      if (kind === "nullable" || kind === "optional") return (x ?? null) as Value;
      return x as Value;
    });
  }

  private fromRow(r: Row): T {
    const out: Record<string, unknown> = {};
    for (const { key, col, kind } of this.cols) {
      const x = r[col];
      if (kind === "json") out[key] = JSON.parse(String(x));
      else if (kind === "bool") out[key] = x === 1;
      else if (kind === "int") out[key] = Number(x);
      else if (kind === "nullable") out[key] = x ?? null;
      else if (kind === "optional") { if (x !== null && x !== undefined) out[key] = x; }
      else out[key] = String(x);
    }
    return out as T;
  }

  list(where: Partial<T> = {}): T[] {
    const conds: string[] = [];
    const args: Value[] = [];
    for (const c of this.cols) {
      const v = where[c.key];
      if (v === undefined) continue;
      conds.push(`${this.q(c.col)} = ?`);
      args.push(c.kind === "bool" ? (v ? 1 : 0) : (v as Value));
    }
    const sql = `SELECT * FROM ${this.table}${conds.length ? " WHERE " + conds.join(" AND ") : ""}`;
    return (this.db.prepare(sql).all(...args) as Row[]).map((r) => this.fromRow(r));
  }

  get(id: string): T | undefined {
    const r = this.db.prepare(`SELECT * FROM ${this.table} WHERE id = ?`).get(id) as Row | undefined;
    return r ? this.fromRow(r) : undefined;
  }

  insert(row: T): void {
    const names = this.cols.map((c) => this.q(c.col)).join(", ");
    this.db.prepare(`INSERT INTO ${this.table} (${names}) VALUES (${this.cols.map(() => "?").join(", ")})`).run(...this.toRow(row));
  }

  update(row: T): void {
    const set = this.cols.filter((c) => c.key !== "id").map((c) => `${this.q(c.col)} = ?`).join(", ");
    const values = this.toRow(row).filter((_, i) => this.cols[i]!.key !== "id");
    const r = this.db.prepare(`UPDATE ${this.table} SET ${set} WHERE id = ?`).run(...values, row.id);
    if (Number(r.changes) !== 1) throw new Error(`Unknown id ${row.id} in ${this.table}`);
  }
}

function rowToAppointment(r: Row): Appointment {
  const a: Appointment = {
    id: String(r.id),
    serviceId: String(r.service_id),
    practitionerId: String(r.practitioner_id),
    date: String(r.date),
    startMin: Number(r.start_min),
    endMin: Number(r.end_min),
    patientName: String(r.patient_name),
    patientPhone: String(r.patient_phone),
    patientEmail: String(r.patient_email),
    note: String(r.note),
    status: String(r.status) as Appointment["status"],
    createdAt: String(r.created_at),
    cancelCode: String(r.cancel_code),
  };
  if (r.patient_id) a.patientId = String(r.patient_id);
  return a;
}

export class SqliteDb implements ClinicStore {
  readonly db: DatabaseSync;
  private depth = 0;

  readonly patients: Table<Patient>;
  readonly notes: Table<ClinicalNote>;
  readonly invoices: Table<Invoice>;
  readonly reminders: Table<Reminder>;
  readonly practitioners: Table<Practitioner>;
  readonly services: Table<Service>;
  readonly staff: Table<StaffRecord>;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
    const d = this.db;
    this.patients = new SqlTable<Patient>(d, "patients", [
      { key: "id", col: "id" }, { key: "fullName", col: "full_name" }, { key: "phone", col: "phone" }, { key: "email", col: "email" },
      { key: "birthDate", col: "birth_date" }, { key: "consentReminders", col: "consent_reminders", kind: "bool" }, { key: "createdAt", col: "created_at" },
    ]);
    this.notes = new SqlTable<ClinicalNote>(d, "notes", [
      { key: "id", col: "id" }, { key: "patientId", col: "patient_id" }, { key: "practitionerId", col: "practitioner_id" },
      { key: "authorId", col: "author_id" }, { key: "text", col: "text" }, { key: "createdAt", col: "created_at" },
    ]);
    this.invoices = new SqlTable<Invoice>(d, "invoices", [
      { key: "id", col: "id" }, { key: "number", col: "number" }, { key: "appointmentId", col: "appointment_id" }, { key: "patientId", col: "patient_id" },
      { key: "lines", col: "lines", kind: "json" }, { key: "totalCents", col: "total_cents", kind: "int" }, { key: "status", col: "status" },
      { key: "issuedAt", col: "issued_at" }, { key: "paidAt", col: "paid_at", kind: "nullable" }, { key: "paymentMethod", col: "payment_method", kind: "nullable" },
    ]);
    this.reminders = new SqlTable<Reminder>(d, "reminders", [
      { key: "id", col: "id" }, { key: "appointmentId", col: "appointment_id" }, { key: "channel", col: "channel" }, { key: "to", col: "to" },
      { key: "dueAt", col: "due_at" }, { key: "body", col: "body" }, { key: "status", col: "status" }, { key: "updatedAt", col: "updated_at" },
    ]);
    this.practitioners = new SqlTable<Practitioner>(d, "practitioners", [
      { key: "id", col: "id" }, { key: "name", col: "name" }, { key: "title", col: "title" }, { key: "hours", col: "hours", kind: "json" },
      { key: "active", col: "active", kind: "bool" },
    ]);
    this.services = new SqlTable<Service>(d, "services", [
      { key: "id", col: "id" }, { key: "name", col: "name" }, { key: "durationMin", col: "duration_min", kind: "int" },
      { key: "priceCents", col: "price_cents", kind: "int" }, { key: "practitionerIds", col: "practitioner_ids", kind: "json" },
      { key: "active", col: "active", kind: "bool" },
    ]);
    this.staff = new SqlTable<StaffRecord>(d, "staff", [
      { key: "id", col: "id" }, { key: "email", col: "email" }, { key: "name", col: "name" }, { key: "role", col: "role" },
      { key: "practitionerId", col: "practitioner_id", kind: "optional" }, { key: "active", col: "active", kind: "bool" },
      { key: "passwordHash", col: "password_hash" },
    ]);
  }

  schemaVersion(): number {
    return Number((this.db.prepare("PRAGMA user_version").get() as Row).user_version);
  }

  private migrate(): void {
    for (const m of MIGRATIONS) {
      if (m.version <= this.schemaVersion()) continue;
      if (m.foreignKeysOff) this.db.exec("PRAGMA foreign_keys = OFF");
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(m.sql);
        if (m.foreignKeysOff) {
          const problems = this.db.prepare("PRAGMA foreign_key_check").all();
          if (problems.length) throw new Error(`Migration ${m.version} left ${problems.length} broken references.`);
        }
        this.db.exec(`PRAGMA user_version = ${m.version}`);
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      } finally {
        if (m.foreignKeysOff) this.db.exec("PRAGMA foreign_keys = ON");
      }
    }
  }

  close(): void {
    this.db.close();
  }

  // --- appointments -------------------------------------------------------
  listByDate(date: ISODate): Appointment[] {
    return (this.db.prepare("SELECT * FROM appointments WHERE date = ?").all(date) as Row[]).map(rowToAppointment);
  }

  listAppointments(q: AppointmentQuery): Appointment[] {
    const conds: string[] = [];
    const args: Value[] = [];
    if (q.from) { conds.push("date >= ?"); args.push(q.from); }
    if (q.to) { conds.push("date <= ?"); args.push(q.to); }
    if (q.patientId) { conds.push("patient_id = ?"); args.push(q.patientId); }
    if (q.practitionerId) { conds.push("practitioner_id = ?"); args.push(q.practitionerId); }
    const sql = `SELECT * FROM appointments${conds.length ? " WHERE " + conds.join(" AND ") : ""}`;
    return (this.db.prepare(sql).all(...args) as Row[]).map(rowToAppointment);
  }

  get(id: string): Appointment | undefined {
    const r = this.db.prepare("SELECT * FROM appointments WHERE id = ?").get(id) as Row | undefined;
    return r ? rowToAppointment(r) : undefined;
  }

  insert(a: Appointment): void {
    this.db
      .prepare(
        `INSERT INTO appointments (id, service_id, practitioner_id, date, start_min, end_min, patient_name,
         patient_phone, patient_email, note, status, created_at, cancel_code, patient_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(a.id, a.serviceId, a.practitionerId, a.date, a.startMin, a.endMin, a.patientName, a.patientPhone,
        a.patientEmail, a.note, a.status, a.createdAt, a.cancelCode, a.patientId ?? null);
  }

  setStatus(id: string, status: Appointment["status"]): void {
    this.db.prepare("UPDATE appointments SET status = ? WHERE id = ?").run(status, id);
  }

  updateAppointment(a: Appointment): void {
    this.db.prepare(
      `UPDATE appointments SET practitioner_id = ?, date = ?, start_min = ?, end_min = ?, status = ?, patient_id = ?,
       patient_name = ?, patient_phone = ?, patient_email = ?, note = ? WHERE id = ?`,
    ).run(a.practitionerId, a.date, a.startMin, a.endMin, a.status, a.patientId ?? null, a.patientName, a.patientPhone, a.patientEmail, a.note, a.id);
  }

  /** BEGIN IMMEDIATE takes the write lock up front, so concurrent bookings are serialised. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }

  // --- audit & settings -----------------------------------------------------
  appendAudit(e: AuditEntry): void {
    this.db.prepare("INSERT INTO audit (id, at, actor_id, actor_name, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?,?,?)")
      .run(e.id, e.at, e.actorId, e.actorName, e.action, e.entity, e.entityId, e.detail);
  }

  listAudit(q: { limit: number; actorId?: string; entity?: string }): AuditEntry[] {
    const conds: string[] = [];
    const args: Value[] = [];
    if (q.actorId) { conds.push("actor_id = ?"); args.push(q.actorId); }
    if (q.entity) { conds.push("entity = ?"); args.push(q.entity); }
    const rows = this.db.prepare(`SELECT * FROM audit${conds.length ? " WHERE " + conds.join(" AND ") : ""} ORDER BY seq DESC LIMIT ?`)
      .all(...args, q.limit) as Row[];
    return rows.map((r) => ({
      id: String(r.id), at: String(r.at), actorId: String(r.actor_id), actorName: String(r.actor_name), action: String(r.action),
      entity: String(r.entity), entityId: String(r.entity_id), detail: String(r.detail),
    }));
  }

  getSettings(): ClinicSettings | undefined {
    const r = this.db.prepare("SELECT data FROM settings WHERE id = 1").get() as Row | undefined;
    return r ? (JSON.parse(String(r.data)) as ClinicSettings) : undefined;
  }

  saveSettings(s: ClinicSettings): void {
    this.db.prepare("INSERT INTO settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(JSON.stringify(s));
  }

  // --- staff & sessions (v1 API, kept) -----------------------------------------
  upsertStaff(u: StaffUser, passwordHash: string): void {
    this.db
      .prepare(
        `INSERT INTO staff (id, email, name, role, practitioner_id, active, password_hash) VALUES (?,?,?,?,?,1,?)
         ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role, practitioner_id = excluded.practitioner_id,
         active = 1, password_hash = excluded.password_hash`,
      )
      .run(u.id, u.email.toLowerCase(), u.name, u.role, u.practitionerId ?? null, passwordHash);
  }

  findStaffByEmail(email: string): (StaffUser & { passwordHash: string }) | undefined {
    return this.staff.list({ email: email.toLowerCase() })[0];
  }

  createSession(tokenHash: string, staffId: string, expiresAt: number): void {
    this.db.prepare("INSERT INTO sessions (token_hash, staff_id, expires_at) VALUES (?,?,?)").run(tokenHash, staffId, expiresAt);
  }

  /** The session's user, re-read on every request: deactivation or a role change applies at once. */
  findSession(tokenHash: string, nowMs: number): StaffUser | undefined {
    const r = this.db
      .prepare(
        `SELECT s.id, s.email, s.name, s.role, s.practitioner_id, s.active FROM sessions x JOIN staff s ON s.id = x.staff_id
         WHERE x.token_hash = ? AND x.expires_at > ? AND s.active = 1`,
      )
      .get(tokenHash, nowMs) as Row | undefined;
    if (!r) return undefined;
    const u: StaffUser = { id: String(r.id), email: String(r.email), name: String(r.name), role: String(r.role) as Role, active: true };
    if (r.practitioner_id) u.practitionerId = String(r.practitioner_id);
    return u;
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  deleteSessionsOf(staffId: string): void {
    this.db.prepare("DELETE FROM sessions WHERE staff_id = ?").run(staffId);
  }

  purgeExpiredSessions(nowMs: number): void {
    this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowMs);
  }
}
