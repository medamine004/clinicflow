// Integration tests: real HTTP server, real SQLite (in memory), real password hashing.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { demoClinic } from "../src/domain/seed.ts";
import { createApp } from "./app.ts";
import { hashPassword } from "./auth.ts";
import { SqliteDb } from "./db.ts";

// Fixed clock: Friday 1 Jan 2027, 10:00 local time. 2027-01-04 is a Monday.
let clock = new Date(2027, 0, 1, 10, 0);
const MONDAY = "2027-01-04";
const STAFF = { email: "reception@test.local", password: "correct-horse-battery" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON in assertions
type Json = Record<string, any>;

let db: SqliteDb;
let server: Server;
let base: string;

async function call(method: string, path: string, body?: unknown, token?: string, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Json, headers: res.headers };
}

const booking = (over: Record<string, unknown> = {}) => ({
  serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540,
  patientName: "Amira Ben Salah", patientPhone: "+216 20 123 456", ...over,
});

async function login(): Promise<string> {
  const r = await call("POST", "/api/auth/login", STAFF);
  expect(r.status).toBe(200);
  return r.json.token as string;
}

beforeAll(async () => {
  db = new SqliteDb(":memory:");
  db.upsertStaff({ id: "u1", email: STAFF.email, name: "Reception", role: "reception" }, hashPassword(STAFF.password));
  server = createApp({ db, clinic: demoClinic, now: () => clock, allowedOrigins: ["http://localhost:5173"] });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  db.close();
});

beforeEach(() => {
  clock = new Date(2027, 0, 1, 10, 0);
  db.db.exec("DELETE FROM appointments; DELETE FROM sessions;");
});

describe("public booking API", () => {
  it("serves clinic info without internal settings", async () => {
    const r = await call("GET", "/api/clinic");
    expect(r.status).toBe(200);
    expect(r.json.services).toHaveLength(5);
    expect(r.json).not.toHaveProperty("minLeadMin");
  });

  it("lists free slots and books one, returning a one-time cancel code", async () => {
    const before = await call("GET", `/api/slots?serviceId=s-consult&date=${MONDAY}`);
    expect(before.json.slots[0]).toMatchObject({ startMin: 540 });

    const r = await call("POST", "/api/appointments", booking());
    expect(r.status).toBe(201);
    expect(r.json.cancelCode).toMatch(/^[\w-]{12}$/);
    expect(r.json.appointment).not.toHaveProperty("cancelCode");
    expect(r.json.appointment).toMatchObject({ status: "booked", endMin: 560 });

    const after = await call("GET", `/api/slots?serviceId=s-consult&date=${MONDAY}`);
    expect(after.json.slots.some((s: { startMin: number }) => s.startMin === 540)).toBe(false);
  });

  it("rejects a double booking with 409", async () => {
    expect((await call("POST", "/api/appointments", booking())).status).toBe(201);
    const r = await call("POST", "/api/appointments", booking({ patientName: "Someone Else" }));
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("slot_unavailable");
  });

  it("allows only one of many simultaneous requests for the same slot", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => call("POST", "/api/appointments", booking({ patientName: `Patient ${"abcdefgh"[i]}` }))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  });

  it("validates input and reports the field", async () => {
    const r = await call("POST", "/api/appointments", booking({ patientPhone: "", patientEmail: "nope" }));
    expect(r.status).toBe(400);
    expect(r.json.error).toMatchObject({ code: "invalid_email", field: "patientEmail" });
    const t = await call("POST", "/api/appointments", booking({ startMin: "09:00" }));
    expect(t.json.error).toMatchObject({ code: "invalid_field", field: "startMin" });
  });

  it("rejects non-JSON bodies, malformed JSON and oversized bodies", async () => {
    const text = await fetch(base + "/api/appointments", { method: "POST", body: "x", headers: { "Content-Type": "text/plain" } });
    expect(text.status).toBe(415);
    const bad = await fetch(base + "/api/appointments", { method: "POST", body: "{", headers: { "Content-Type": "application/json" } });
    expect(bad.status).toBe(400);
    const big = await call("POST", "/api/appointments", booking({ note: "x".repeat(20_000) }));
    expect(big.status).toBe(413);
  });

  it("lets a patient cancel with the code, but not with a wrong code or after the cutoff", async () => {
    const { json } = await call("POST", "/api/appointments", booking({ startMin: 600 }));
    const id = json.appointment.id as string;

    const wrong = await call("POST", `/api/appointments/${id}/cancel`, { code: "not-the-code" });
    expect(wrong.status).toBe(404);

    clock = new Date(2027, 0, 4, 8, 30); // 90 min before, cutoff is 120 min
    const late = await call("POST", `/api/appointments/${id}/cancel`, { code: json.cancelCode });
    expect(late.status).toBe(409);
    expect(late.json.error.code).toBe("cancel_too_late");

    clock = new Date(2027, 0, 3, 12, 0);
    const ok = await call("POST", `/api/appointments/${id}/cancel`, { code: json.cancelCode });
    expect(ok.status).toBe(200);
    expect(ok.json.appointment.status).toBe("cancelled");
  });

  it("returns 404 for unknown endpoints and an error body for unknown services", async () => {
    expect((await call("GET", "/api/nope")).status).toBe(404);
    const r = await call("GET", `/api/slots?serviceId=nope&date=${MONDAY}`);
    expect(r.status).toBe(404);
    expect(r.json.error.code).toBe("service_not_found");
  });
});

describe("staff API and authentication", () => {
  it("refuses staff routes without a valid token", async () => {
    expect((await call("GET", `/api/staff/agenda?date=${MONDAY}`)).status).toBe(401);
    expect((await call("GET", `/api/staff/agenda?date=${MONDAY}`, undefined, "x".repeat(43))).status).toBe(401);
  });

  it("rejects a wrong password and rate-limits repeated attempts", async () => {
    const bad = { email: "limit@test.local", password: "wrong" };
    for (let i = 0; i < 5; i++) expect((await call("POST", "/api/auth/login", bad)).status).toBe(401);
    expect((await call("POST", "/api/auth/login", bad)).status).toBe(429);
  });

  it("shows the agenda with patient details and day statistics", async () => {
    await call("POST", "/api/appointments", booking());
    const token = await login();
    const r = await call("GET", `/api/staff/agenda?date=${MONDAY}`, undefined, token);
    expect(r.status).toBe(200);
    expect(r.json.appointments[0]).toMatchObject({ patientName: "Amira Ben Salah" });
    expect(r.json.appointments[0]).not.toHaveProperty("cancelCode");
    expect(r.json.stats.booked).toBe(1);
  });

  it("lets staff mark outcomes only after the start and cancel late bookings", async () => {
    const { json } = await call("POST", "/api/appointments", booking());
    const id = json.appointment.id as string;
    let token = await login();

    const early = await call("POST", `/api/staff/appointments/${id}/status`, { status: "completed" }, token);
    expect(early.status).toBe(409);

    clock = new Date(2027, 0, 4, 9, 5);
    token = await login(); // the 8-hour session expired while the clock moved forward
    const done = await call("POST", `/api/staff/appointments/${id}/status`, { status: "completed" }, token);
    expect(done.json.appointment.status).toBe("completed");

    const again = await call("POST", `/api/staff/appointments/${id}/status`, { status: "cancelled" }, token);
    expect(again.status).toBe(409);
  });

  it("expires sessions and invalidates them on logout", async () => {
    const token = await login();
    expect((await call("GET", "/api/staff/me", undefined, token)).status).toBe(200);
    expect((await call("POST", "/api/auth/logout", undefined, token)).status).toBe(200);
    expect((await call("GET", "/api/staff/me", undefined, token)).status).toBe(401);

    const t2 = await login();
    clock = new Date(clock.getTime() + 9 * 3600_000);
    expect((await call("GET", "/api/staff/me", undefined, t2)).status).toBe(401);
  });

  it("stores only a hash of the session token", async () => {
    const token = await login();
    const rows = db.db.prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
  });

  it("sends CORS headers only to allowed origins", async () => {
    const ok = await call("GET", "/api/health", undefined, undefined, { Origin: "http://localhost:5173" });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const other = await call("GET", "/api/health", undefined, undefined, { Origin: "https://evil.example" });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});
