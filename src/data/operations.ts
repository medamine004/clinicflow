// The staff API as one table: method, path and the service call behind it.
// The Node server routes requests with it, the HTTP client builds requests from it,
// and the browser demo calls the same functions directly. One definition, three users.
import { DomainError } from "../domain/types.ts";
import type { Invoice, StaffUser } from "../domain/types.ts";
import { ClinicService } from "./clinicService.ts";

export interface OpContext {
  svc: ClinicService;
  actor: StaffUser;
}

type Method = "GET" | "POST" | "PUT";
interface Spec {
  method: Method;
  /** ":name" segments are filled from the input object. */
  path: string;
  run: (c: OpContext, input: never) => unknown;
}

/** Checks a value from a request is a bounded string (path, query or JSON body). */
function s(v: unknown, field: string, max = 4000): string {
  if (typeof v !== "string" || v.length > max) throw new DomainError("invalid_field", `${field} must be text.`, field);
  return v;
}
function n(v: unknown, field: string): number {
  const x = typeof v === "string" && v !== "" ? Number(v) : v;
  if (typeof x !== "number" || !Number.isInteger(x)) throw new DomainError("invalid_field", `${field} must be a whole number.`, field);
  return x;
}
const opt = <T,>(v: unknown, f: (v: unknown) => T): T | undefined => (v === undefined || v === "" ? undefined : f(v));

type Body = Record<string, unknown>;

export const OPS = {
  me: { method: "GET", path: "/api/v2/me", run: (c: OpContext) => ({ user: c.actor, permissions: ClinicService.permissions(c.actor) }) },
  dashboard: { method: "GET", path: "/api/v2/dashboard", run: (c: OpContext) => c.svc.dashboard(c.actor) },
  config: {
    method: "GET", path: "/api/v2/config",
    run: (c: OpContext) => { c.svc.getSettings(c.actor); return c.svc.clinic(); },
  },
  schedule: {
    method: "GET", path: "/api/v2/schedule",
    run: (c: OpContext, i: { from: string; days?: number | string }) => c.svc.schedule(c.actor, s(i.from, "from", 10), opt(i.days, (v) => n(v, "days"))),
  },
  slots: {
    method: "GET", path: "/api/v2/slots",
    run: (c: OpContext, i: { serviceId: string; date: string; practitionerId?: string }) => {
      c.svc.getSettings(c.actor);
      return c.svc.booking.slots(s(i.serviceId, "serviceId", 64), s(i.date, "date", 10), opt(i.practitionerId, (v) => s(v, "practitionerId", 64)));
    },
  },
  book: {
    method: "POST", path: "/api/v2/appointments",
    run: (c: OpContext, i: Body & { patientId?: string }) => c.svc.staffBook(c.actor, {
      serviceId: s(i.serviceId, "serviceId", 64), practitionerId: s(i.practitionerId, "practitionerId", 64), date: s(i.date, "date", 10),
      startMin: n(i.startMin, "startMin"), patientName: s(i.patientName ?? "", "patientName", 80), patientPhone: s(i.patientPhone ?? "", "patientPhone", 32),
      patientEmail: s(i.patientEmail ?? "", "patientEmail", 254), note: s(i.note ?? "", "note", 500),
      ...(i.patientId ? { patientId: s(i.patientId, "patientId", 64) } : {}),
    }),
  },
  reschedule: {
    method: "POST", path: "/api/v2/appointments/:id/reschedule",
    run: (c: OpContext, i: { id: string; date: string; startMin: number; practitionerId: string }) => c.svc.reschedule(c.actor, s(i.id, "id", 64), {
      date: s(i.date, "date", 10), startMin: n(i.startMin, "startMin"), practitionerId: s(i.practitionerId, "practitionerId", 64),
    }),
  },
  setStatus: {
    method: "POST", path: "/api/v2/appointments/:id/status",
    run: (c: OpContext, i: { id: string; status: "cancelled" | "completed" | "no_show" }) => {
      if (!["cancelled", "completed", "no_show"].includes(i.status)) throw new DomainError("invalid_field", "status must be cancelled, completed or no_show.", "status");
      return c.svc.setStatus(c.actor, s(i.id, "id", 64), i.status);
    },
  },
  patients: {
    method: "GET", path: "/api/v2/patients",
    run: (c: OpContext, i: { search?: string }) => c.svc.listPatients(c.actor, { search: opt(i.search, (v) => s(v, "search", 100)) ?? "" }),
  },
  patient: { method: "GET", path: "/api/v2/patients/:id", run: (c: OpContext, i: { id: string }) => c.svc.getPatient(c.actor, s(i.id, "id", 64)) },
  createPatient: { method: "POST", path: "/api/v2/patients", run: (c: OpContext, i: Body) => c.svc.createPatient(c.actor, i) },
  updatePatient: {
    method: "PUT", path: "/api/v2/patients/:id",
    run: (c: OpContext, i: Body & { id: string }) => { const { id, ...rest } = i; return c.svc.updatePatient(c.actor, s(id, "id", 64), rest); },
  },
  addNote: {
    method: "POST", path: "/api/v2/patients/:id/notes",
    run: (c: OpContext, i: { id: string; text: string }) => c.svc.addNote(c.actor, s(i.id, "id", 64), { text: i.text }),
  },
  invoices: {
    method: "GET", path: "/api/v2/invoices",
    run: (c: OpContext, i: { status?: Invoice["status"] }) => {
      if (i.status && !["issued", "paid", "void"].includes(i.status)) throw new DomainError("invalid_field", "Unknown status.", "status");
      return c.svc.listInvoices(c.actor, i.status ? { status: i.status } : {});
    },
  },
  billable: { method: "GET", path: "/api/v2/billable", run: (c: OpContext) => c.svc.billable(c.actor) },
  createInvoice: {
    method: "POST", path: "/api/v2/invoices",
    run: (c: OpContext, i: { appointmentId: string }) => c.svc.createInvoice(c.actor, s(i.appointmentId, "appointmentId", 64)),
  },
  payInvoice: {
    method: "POST", path: "/api/v2/invoices/:id/pay",
    run: (c: OpContext, i: { id: string; method: string }) => c.svc.markPaid(c.actor, s(i.id, "id", 64), s(i.method, "method", 20)),
  },
  voidInvoice: {
    method: "POST", path: "/api/v2/invoices/:id/void",
    run: (c: OpContext, i: { id: string; reason: string }) => c.svc.voidInvoice(c.actor, s(i.id, "id", 64), s(i.reason, "reason", 300)),
  },
  reminders: { method: "GET", path: "/api/v2/reminders", run: (c: OpContext) => c.svc.listReminders(c.actor) },
  generateReminders: { method: "POST", path: "/api/v2/reminders/generate", run: (c: OpContext) => c.svc.generateReminders(c.actor) },
  dispatchReminders: { method: "POST", path: "/api/v2/reminders/dispatch", run: (c: OpContext) => c.svc.dispatchReminders(c.actor) },
  report: {
    method: "GET", path: "/api/v2/reports",
    run: (c: OpContext, i: { from: string; to: string }) => c.svc.report(c.actor, s(i.from, "from", 10), s(i.to, "to", 10)),
  },
  audit: {
    method: "GET", path: "/api/v2/audit",
    run: (c: OpContext, i: { limit?: number | string; actorId?: string; entity?: string }) => {
      const limit = opt(i.limit, (v) => n(v, "limit"));
      const actorId = opt(i.actorId, (v) => s(v, "actorId", 64));
      const entity = opt(i.entity, (v) => s(v, "entity", 32));
      return c.svc.audit(c.actor, { ...(limit ? { limit } : {}), ...(actorId ? { actorId } : {}), ...(entity ? { entity } : {}) });
    },
  },
  settings: { method: "GET", path: "/api/v2/settings", run: (c: OpContext) => c.svc.getSettings(c.actor) },
  updateSettings: { method: "PUT", path: "/api/v2/settings", run: (c: OpContext, i: Body) => c.svc.updateSettings(c.actor, i) },
  savePractitioner: { method: "POST", path: "/api/v2/practitioners", run: (c: OpContext, i: Body) => c.svc.savePractitioner(c.actor, i) },
  saveService: { method: "POST", path: "/api/v2/services", run: (c: OpContext, i: Body) => c.svc.saveService(c.actor, i) },
  staff: { method: "GET", path: "/api/v2/staff", run: (c: OpContext) => c.svc.listStaff(c.actor) },
  createStaff: { method: "POST", path: "/api/v2/staff", run: (c: OpContext, i: Body) => c.svc.createStaff(c.actor, i) },
  updateStaff: {
    method: "PUT", path: "/api/v2/staff/:id",
    run: (c: OpContext, i: Body & { id: string }) => { const { id, ...rest } = i; return c.svc.updateStaff(c.actor, s(id, "id", 64), rest); },
  },
  updateProfile: { method: "PUT", path: "/api/v2/profile", run: (c: OpContext, i: { name: string }) => c.svc.updateProfile(c.actor, { name: i.name }) },
  changePassword: {
    method: "POST", path: "/api/v2/profile/password",
    run: (c: OpContext, i: { current: string; next: string }) => { c.svc.changePassword(c.actor, s(i.current, "current", 200), i.next); return { ok: true }; },
  },
} satisfies Record<string, Spec>;

export type OpName = keyof typeof OPS;
export type OpInput<K extends OpName> = Parameters<(typeof OPS)[K]["run"]> extends [OpContext, infer I] ? I : Record<never, never>;
export type OpOutput<K extends OpName> = Awaited<ReturnType<(typeof OPS)[K]["run"]>>;

/** Matches a request to an operation. Path parameters are returned as input fields. */
export function matchOp(method: string, pathname: string): { name: OpName; params: Record<string, string> } | null {
  for (const [name, spec] of Object.entries(OPS) as [OpName, Spec][]) {
    if (spec.method !== method) continue;
    const want = spec.path.split("/");
    const got = pathname.split("/");
    if (want.length !== got.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < want.length; i++) {
      const w = want[i]!;
      const g = got[i]!;
      if (w.startsWith(":")) {
        if (!/^[\w-]{1,64}$/.test(g)) { ok = false; break; }
        params[w.slice(1)] = g;
      } else if (w !== g) { ok = false; break; }
    }
    if (ok) return { name, params };
  }
  return null;
}

/** Builds the URL path and remaining input for a client request. */
export function buildPath(name: OpName, input: Record<string, unknown>): { path: string; rest: Record<string, unknown> } {
  const rest = { ...input };
  const path = OPS[name].path.replace(/:(\w+)/g, (_, k: string) => {
    const v = rest[k];
    delete rest[k];
    return encodeURIComponent(String(v));
  });
  return { path, rest };
}

/** Runs an operation in-process (used by the server after routing, and by the demo). */
export function runOp<K extends OpName>(name: K, ctx: OpContext, input: OpInput<K>): OpOutput<K> {
  return (OPS[name].run as (c: OpContext, i: unknown) => OpOutput<K>)(ctx, input);
}
