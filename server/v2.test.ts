// v2 integration tests: real HTTP server, real SQLite file schema and migrations, real scrypt hashing.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { demoClinic } from "../src/domain/seed.ts";
import { createApp } from "./app.ts";
import { hashPassword } from "./auth.ts";
import { MIGRATIONS, SqliteDb } from "./db.ts";

let clock = new Date(2027, 0, 1, 10, 0);
const MONDAY = "2027-01-04";
const PW = "correct-horse-battery";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON in assertions
type Json = Record<string, any>;

let db: SqliteDb;
let server: Server;
let base: string;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Json };
}

async function login(email: string): Promise<string> {
  const r = await call("POST", "/api/auth/login", { email, password: PW });
  expect(r.status).toBe(200);
  expect(r.json.user).not.toHaveProperty("passwordHash");
  return r.json.token as string;
}

beforeAll(async () => {
  db = new SqliteDb(":memory:");
  db.upsertStaff({ id: "u-admin", email: "admin@test.local", name: "Ada Admin", role: "admin" }, hashPassword(PW));
  server = createApp({ db, clinic: demoClinic, now: () => clock, sessionTtlMs: 30 * 86_400_000 });
  db.upsertStaff({ id: "u-rec", email: "rec@test.local", name: "Rami Reception", role: "reception" }, hashPassword(PW));
  db.upsertStaff({ id: "u-sara", email: "sara@test.local", name: "Dr. Sara Haddad", role: "practitioner", practitionerId: "p-sara" }, hashPassword(PW));
  db.upsertStaff({ id: "u-you", email: "you@test.local", name: "Dr. Youssef Mansour", role: "practitioner", practitionerId: "p-youssef" }, hashPassword(PW));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); db.close(); });

describe("migrations", () => {
  it("upgrades a v1 database in place and keeps its appointments and staff", () => {
    const dir = mkdtempSync(join(tmpdir(), "clinicflow-"));
    const file = join(dir, "v1.db");
    const old = new DatabaseSync(file);
    old.exec(MIGRATIONS[0]!.sql); // the exact v1 schema, user_version 0 as v1 left it
    old.prepare("INSERT INTO appointments VALUES ('a1','s-consult','p-sara','2027-01-04',540,560,'Amira Ben Salah','+21620123456','','', 'booked','2027-01-01T10:00:00Z','code')").run();
    old.prepare("INSERT INTO staff VALUES ('s1','old@test.local','Old Admin','admin','hash')").run();
    old.close();

    const up = new SqliteDb(file);
    expect(up.schemaVersion()).toBe(MIGRATIONS.length);
    expect(up.get("a1")).toMatchObject({ patientName: "Amira Ben Salah", status: "booked" });
    expect(up.findStaffByEmail("old@test.local")).toMatchObject({ role: "admin", active: true });
    up.close();
    const again = new SqliteDb(file); // idempotent: nothing re-runs
    expect(again.schemaVersion()).toBe(MIGRATIONS.length);
    again.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("makes the audit log append-only at the database level", () => {
    db.appendAudit({ id: "t-1", at: "x", actorId: "a", actorName: "A", action: "test", entity: "e", entityId: "1", detail: "" });
    expect(() => db.db.exec("UPDATE audit SET detail = 'changed' WHERE id = 't-1'")).toThrow(/append-only/);
    expect(() => db.db.exec("DELETE FROM audit WHERE id = 't-1'")).toThrow(/append-only/);
  });
});

describe("v2 API with roles", () => {
  let admin: string, rec: string, sara: string, you: string;
  let patientId: string, apptId: string;

  beforeAll(async () => {
    admin = await login("admin@test.local");
    rec = await login("rec@test.local");
    sara = await login("sara@test.local");
    you = await login("you@test.local");
  });

  it("requires a session and reports the caller's permissions", async () => {
    expect((await call("GET", "/api/v2/dashboard")).status).toBe(401);
    const me = await call("GET", "/api/v2/me", undefined, sara);
    expect(me.json.user).toMatchObject({ role: "practitioner", practitionerId: "p-sara" });
    expect(me.json.permissions).toContain("notes.write");
    expect(me.json.permissions).not.toContain("billing.manage");
  });

  it("creates a patient and validates input with the field name", async () => {
    const bad = await call("POST", "/api/v2/patients", { fullName: "Salma Bouaziz", phone: "12" }, rec);
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatchObject({ code: "invalid_field", field: "phone" });
    const ok = await call("POST", "/api/v2/patients", { fullName: "Salma Bouaziz", phone: "+216 20 555 111", consentReminders: true }, rec);
    expect(ok.status).toBe(201);
    patientId = ok.json.id;
    const dup = await call("POST", "/api/v2/patients", { fullName: "Salma Bouaziz", phone: "+21620555111" }, rec);
    expect(dup.status).toBe(409);
  });

  it("books for the patient, and only Dr. Sara can see and annotate the record", async () => {
    const b = await call("POST", "/api/v2/appointments", { serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540, patientId }, rec);
    expect(b.status).toBe(201);
    apptId = b.json.id;
    expect(b.json).not.toHaveProperty("cancelCode");
    expect((await call("POST", `/api/v2/patients/${patientId}/notes`, { text: "First visit." }, rec)).status).toBe(403);
    expect((await call("GET", `/api/v2/patients/${patientId}`, undefined, you)).status).toBe(403);
    expect((await call("POST", `/api/v2/patients/${patientId}/notes`, { text: "First visit, no concerns." }, sara)).status).toBe(201);
    const recView = await call("GET", `/api/v2/patients/${patientId}`, undefined, rec);
    expect(recView.json.notes).toBeNull();
    const saraView = await call("GET", `/api/v2/patients/${patientId}`, undefined, sara);
    expect(saraView.json.notes[0].text).toBe("First visit, no concerns.");
    const yourSchedule = await call("GET", `/api/v2/schedule?from=${MONDAY}&days=1`, undefined, you);
    expect(yourSchedule.json.appointments).toEqual([]);
  });

  it("bills the visit once, enforced by the API and by a unique index", async () => {
    clock = new Date(2027, 0, 4, 12, 0);
    expect((await call("POST", `/api/v2/appointments/${apptId}/status`, { status: "completed" }, sara)).status).toBe(200);
    expect((await call("POST", "/api/v2/invoices", { appointmentId: apptId }, sara)).status).toBe(403);
    const inv = await call("POST", "/api/v2/invoices", { appointmentId: apptId }, rec);
    expect(inv.status).toBe(201);
    expect(inv.json.number).toBe("CF-2027-0001");
    expect((await call("POST", "/api/v2/invoices", { appointmentId: apptId }, rec)).status).toBe(409);
    expect(() => db.db.prepare("INSERT INTO invoices VALUES ('x','CF-X',?,?,'[]',0,'issued','t',NULL,NULL)").run(apptId, patientId)).toThrow(/UNIQUE/);
    const paid = await call("POST", `/api/v2/invoices/${inv.json.id}/pay`, { method: "card" }, rec);
    expect(paid.json).toMatchObject({ status: "paid", paymentMethod: "card" });
    const report = await call("GET", `/api/v2/reports?from=${MONDAY}&to=${MONDAY}`, undefined, admin);
    expect(report.json.totals).toMatchObject({ completed: 1, revenueCents: 5000 });
  });

  it("records reminders as not sent when no provider is configured", async () => {
    clock = new Date(2027, 0, 4, 12, 0);
    await call("POST", "/api/v2/appointments", { serviceId: "s-consult", practitionerId: "p-sara", date: "2027-01-05", startMin: 540, patientId }, rec);
    const gen = await call("POST", "/api/v2/reminders/generate", {}, rec);
    expect(gen.json).toHaveLength(1);
    expect(gen.json[0].status).toBe("not_sent_no_provider");
    expect((await call("POST", "/api/v2/reminders/dispatch", {}, rec)).status).toBe(501);
  });

  it("keeps an audit trail only administrators can read", async () => {
    expect((await call("GET", "/api/v2/audit", undefined, rec)).status).toBe(403);
    const log = await call("GET", "/api/v2/audit?limit=50", undefined, admin);
    const actions = (log.json as Json[]).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["patient.create", "appointment.create", "note.create", "patient.view_with_notes", "invoice.issue", "invoice.paid"]));
  });

  it("ends a deactivated user's sessions immediately", async () => {
    const r = await call("PUT", "/api/v2/staff/u-you", { name: "Dr. Youssef Mansour", role: "practitioner", practitionerId: "p-youssef", active: false }, admin);
    expect(r.status).toBe(200);
    expect((await call("GET", "/api/v2/me", undefined, you)).status).toBe(401);
    expect((await call("POST", "/api/auth/login", { email: "you@test.local", password: PW })).status).toBe(401);
  });

  it("rate-limits public bookings per address", async () => {
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await call("POST", "/api/appointments", { serviceId: "s-x" })).status;
    expect(last).toBe(429);
  });
});
