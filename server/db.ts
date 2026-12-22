// SQLite persistence using Node's built-in driver (node:sqlite), so the API needs no native add-ons.
import { DatabaseSync } from "node:sqlite";
import type { Appointment, ISODate, Role, StaffUser } from "../src/domain/types.ts";
import type { AppointmentStore } from "../src/data/service.ts";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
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
);
`;

type Row = Record<string, string | number | null>;

function rowToAppointment(r: Row): Appointment {
  return {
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
}

export class SqliteDb implements AppointmentStore {
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  // --- appointments -------------------------------------------------------
  listByDate(date: ISODate): Appointment[] {
    return (this.db.prepare("SELECT * FROM appointments WHERE date = ?").all(date) as Row[]).map(rowToAppointment);
  }

  get(id: string): Appointment | undefined {
    const r = this.db.prepare("SELECT * FROM appointments WHERE id = ?").get(id) as Row | undefined;
    return r ? rowToAppointment(r) : undefined;
  }

  insert(a: Appointment): void {
    this.db
      .prepare(
        `INSERT INTO appointments (id, service_id, practitioner_id, date, start_min, end_min, patient_name,
         patient_phone, patient_email, note, status, created_at, cancel_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(a.id, a.serviceId, a.practitionerId, a.date, a.startMin, a.endMin, a.patientName, a.patientPhone,
        a.patientEmail, a.note, a.status, a.createdAt, a.cancelCode);
  }

  setStatus(id: string, status: Appointment["status"]): void {
    this.db.prepare("UPDATE appointments SET status = ? WHERE id = ?").run(status, id);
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

  // --- staff & sessions ---------------------------------------------------
  upsertStaff(u: StaffUser, passwordHash: string): void {
    this.db
      .prepare(
        `INSERT INTO staff (id, email, name, role, password_hash) VALUES (?,?,?,?,?)
         ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role, password_hash = excluded.password_hash`,
      )
      .run(u.id, u.email.toLowerCase(), u.name, u.role, passwordHash);
  }

  findStaffByEmail(email: string): (StaffUser & { passwordHash: string }) | undefined {
    const r = this.db.prepare("SELECT * FROM staff WHERE email = ?").get(email.toLowerCase()) as Row | undefined;
    return r
      ? { id: String(r.id), email: String(r.email), name: String(r.name), role: String(r.role) as Role, passwordHash: String(r.password_hash) }
      : undefined;
  }

  createSession(tokenHash: string, staffId: string, expiresAt: number): void {
    this.db.prepare("INSERT INTO sessions (token_hash, staff_id, expires_at) VALUES (?,?,?)").run(tokenHash, staffId, expiresAt);
  }

  findSession(tokenHash: string, nowMs: number): StaffUser | undefined {
    const r = this.db
      .prepare(
        `SELECT s.id, s.email, s.name, s.role FROM sessions x JOIN staff s ON s.id = x.staff_id
         WHERE x.token_hash = ? AND x.expires_at > ?`,
      )
      .get(tokenHash, nowMs) as Row | undefined;
    return r ? { id: String(r.id), email: String(r.email), name: String(r.name), role: String(r.role) as Role } : undefined;
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  purgeExpiredSessions(nowMs: number): void {
    this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowMs);
  }
}
