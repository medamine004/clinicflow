// REST API on node:http. No framework: a small router, JSON parsing with a size cap,
// input validation, bearer-token auth for staff routes, and one error format.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { ClinicService } from "../src/data/clinicService.ts";
import type { Notifier } from "../src/data/clinicService.ts";
import { matchOp, runOp } from "../src/data/operations.ts";
import type { OpInput } from "../src/data/operations.ts";
import { authorize, scopedPractitioner } from "../src/domain/permissions.ts";
import { dayStats } from "../src/domain/scheduling.ts";
import { isValidDate, nowFromDate } from "../src/domain/time.ts";
import { DomainError } from "../src/domain/types.ts";
import type { BookingInput, Clinic, Now, StaffUser } from "../src/domain/types.ts";
import { hashPassword, LoginLimiter, newSessionToken, sha256, verifyPassword } from "./auth.ts";
import type { SqliteDb } from "./db.ts";

export interface AppOptions {
  db: SqliteDb;
  /** Copied into the database on first start only; afterwards the clinic is edited in Settings. */
  clinic: Clinic;
  notifier?: Notifier;
  now?: () => Date;
  /** Origins allowed to call the API from a browser (CORS). */
  allowedOrigins?: string[];
  sessionTtlMs?: number;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const MAX_BODY = 16 * 1024;
const CREATES = new Set(["book", "createPatient", "addNote", "createInvoice", "createStaff", "generateReminders"]);
/** Verified against when the e-mail is unknown, so a failed login takes the same time either way. */
const DUMMY_HASH = hashPassword("timing-equaliser-not-a-real-password");

const STATUS_FOR: Record<string, number> = {
  slot_unavailable: 409,
  not_cancellable: 409,
  cancel_too_late: 409,
  invalid_transition: 409,
  not_started: 409,
  booking_not_found: 404,
  patient_not_found: 404,
  invoice_not_found: 404,
  staff_not_found: 404,
  already_invoiced: 409,
  not_billable: 409,
  patient_exists: 409,
  email_taken: 409,
  last_admin: 409,
  self_lockout: 409,
  not_reschedulable: 409,
  unauthorized: 401,
  forbidden: 403,
  invalid_credentials: 400,
  no_provider: 501,
  appointment_not_found: 404,
  service_not_found: 404,
  practitioner_not_found: 404,
};

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "body_too_large", "Request body is too large.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON.");
  }
}

function obj(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new HttpError(400, "invalid_body", "Expected a JSON object.");
  return v as Record<string, unknown>;
}

function str(o: Record<string, unknown>, key: string, max = 200, required = true): string {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new DomainError("missing_field", `${key} is required.`, key);
    return "";
  }
  if (typeof v !== "string" || v.length > max) throw new DomainError("invalid_field", `${key} must be a string of at most ${max} characters.`, key);
  return v;
}

function int(o: Record<string, unknown>, key: string): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isInteger(v)) throw new DomainError("invalid_field", `${key} must be an integer.`, key);
  return v;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(json);
}

export function createApp(opts: AppOptions): Server {
  const clock = opts.now ?? (() => new Date());
  const now = (): Now => nowFromDate(clock());
  const ttl = opts.sessionTtlMs ?? 8 * 3600_000;
  const limiter = new LoginLimiter();
  // Public bookings: at most 20 per address per 10 minutes, against spam.
  const bookingLimiter = new LoginLimiter(20, 10 * 60_000);
  ClinicService.seed(opts.db, opts.clinic);
  const svc = new ClinicService({
    store: opts.db,
    now,
    newId: () => randomUUID(),
    newCode: () => randomBytes(9).toString("base64url"),
    timestamp: () => clock().toISOString(),
    hashPassword,
    verifyPassword,
    ...(opts.notifier ? { notifier: opts.notifier } : {}),
  });
  const service = svc.booking;

  function staffFrom(req: IncomingMessage): StaffUser {
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization ?? "");
    const user = m ? opts.db.findSession(sha256(m[1]!), clock().getTime()) : undefined;
    if (!user) throw new HttpError(401, "unauthorized", "Sign in as clinic staff to use this endpoint.");
    return user;
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method ?? "GET";
    let m: RegExpExecArray | null;

    if (method === "GET" && path === "/api/health") return send(res, 200, { ok: true });

    if (method === "GET" && path === "/api/clinic") {
      const { name, timezoneLabel, slotStepMin, maxDaysAhead, cancelCutoffMin, services, practitioners } = svc.clinic();
      return send(res, 200, {
        name, timezoneLabel, slotStepMin, maxDaysAhead, cancelCutoffMin,
        services: services.filter((s) => s.active !== false),
        practitioners: practitioners.filter((p) => p.active !== false).map(({ id, name, title, hours }) => ({ id, name, title, hours })),
      });
    }

    if (method === "GET" && path === "/api/slots") {
      const serviceId = url.searchParams.get("serviceId") ?? "";
      const date = url.searchParams.get("date") ?? "";
      const practitionerId = url.searchParams.get("practitionerId") ?? undefined;
      if (!serviceId) throw new DomainError("missing_field", "serviceId is required.", "serviceId");
      if (!isValidDate(date)) throw new DomainError("invalid_date", "date must be YYYY-MM-DD.", "date");
      return send(res, 200, { date, slots: service.slots(serviceId, date, practitionerId) });
    }

    if (method === "POST" && path === "/api/appointments") {
      if (!bookingLimiter.allow(req.socket.remoteAddress ?? "?", clock().getTime())) {
        throw new HttpError(429, "too_many_requests", "Too many bookings from this address. Try again later.");
      }
      const b = obj(await readJson(req));
      const input: BookingInput = {
        serviceId: str(b, "serviceId", 64),
        practitionerId: str(b, "practitionerId", 64),
        date: str(b, "date", 10),
        startMin: int(b, "startMin"),
        patientName: str(b, "patientName", 80),
        patientPhone: str(b, "patientPhone", 32, false),
        patientEmail: str(b, "patientEmail", 254, false),
        note: str(b, "note", 500, false),
      };
      return send(res, 201, service.book(input));
    }

    if ((m = /^\/api\/appointments\/([\w-]{1,64})\/lookup$/.exec(path)) && method === "POST") {
      const b = obj(await readJson(req));
      return send(res, 200, { appointment: service.findForPatient(m[1]!, str(b, "code", 64)) });
    }

    if ((m = /^\/api\/appointments\/([\w-]{1,64})\/cancel$/.exec(path)) && method === "POST") {
      const b = obj(await readJson(req));
      return send(res, 200, { appointment: service.cancelByPatient(m[1]!, str(b, "code", 64)) });
    }

    if (method === "POST" && path === "/api/auth/login") {
      const b = obj(await readJson(req));
      const email = str(b, "email", 254).toLowerCase();
      const password = str(b, "password", 200);
      const key = `${req.socket.remoteAddress}|${email}`;
      if (!limiter.allow(key, clock().getTime())) throw new HttpError(429, "too_many_attempts", "Too many sign-in attempts. Try again in 15 minutes.");
      const user = opts.db.findStaffByEmail(email);
      const ok = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !ok || user.active === false) throw new HttpError(401, "invalid_credentials", "E-mail or password is incorrect.");
      limiter.reset(key);
      const { token, tokenHash } = newSessionToken();
      opts.db.purgeExpiredSessions(clock().getTime());
      opts.db.createSession(tokenHash, user.id, clock().getTime() + ttl);
      const { passwordHash: _h, ...publicUser } = user;
      void _h;
      return send(res, 200, { token, user: publicUser });
    }

    if (method === "POST" && path === "/api/auth/logout") {
      staffFrom(req);
      opts.db.deleteSession(sha256(req.headers.authorization!.slice(7)));
      return send(res, 200, { ok: true });
    }

    if (method === "GET" && path === "/api/staff/me") return send(res, 200, { user: staffFrom(req) });

    // v1 staff endpoints, kept for compatibility. They now apply roles like v2.
    if (method === "GET" && path === "/api/staff/agenda") {
      const actor = authorize(staffFrom(req), "agenda.read");
      const date = url.searchParams.get("date") ?? "";
      if (!isValidDate(date)) throw new DomainError("invalid_date", "date must be YYYY-MM-DD.", "date");
      const own = scopedPractitioner(actor);
      if (!own) return send(res, 200, service.agenda(date));
      const mine = service.agenda(date).appointments.filter((a) => a.practitionerId === own);
      return send(res, 200, { appointments: mine, stats: dayStats(svc.clinic(), opts.db.listByDate(date).filter((a) => a.practitionerId === own), date) });
    }

    if ((m = /^\/api\/staff\/appointments\/([\w-]{1,64})\/status$/.exec(path)) && method === "POST") {
      const actor = staffFrom(req);
      const status = str(obj(await readJson(req)), "status", 20);
      if (status !== "cancelled" && status !== "completed" && status !== "no_show") {
        throw new DomainError("invalid_field", "status must be cancelled, completed or no_show.", "status");
      }
      return send(res, 200, { appointment: svc.setStatus(actor, m[1]!, status) });
    }

    // v2: every staff operation from the shared table (src/data/operations.ts).
    const op = matchOp(method, path);
    if (op) {
      const actor = staffFrom(req);
      const input: Record<string, unknown> = { ...Object.fromEntries(url.searchParams), ...op.params };
      if (method !== "GET") Object.assign(input, method === "POST" && req.headers["content-length"] === "0" ? {} : obj(await readJson(req)), op.params);
      const result = await runOp(op.name, { svc, actor }, input as OpInput<typeof op.name>);
      if (op.name === "updateStaff" && (result as StaffUser).active === false) opts.db.deleteSessionsOf((result as StaffUser).id);
      return send(res, CREATES.has(op.name) ? 201 : 200, result);
    }

    throw new HttpError(404, "not_found", "No such endpoint.");
  }

  return createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && opts.allowedOrigins?.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    route(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return send(res, err.status, { error: { code: err.code, message: err.message } });
      if (err instanceof DomainError) {
        return send(res, STATUS_FOR[err.code] ?? 400, { error: { code: err.code, message: err.message, field: err.field } });
      }
      console.error(err);
      send(res, 500, { error: { code: "internal", message: "Something went wrong." } });
    });
  });
}
