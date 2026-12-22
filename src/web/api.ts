// One client interface, two implementations:
//  - HttpApi talks to the Node REST API (set VITE_API_URL at build time);
//  - DemoApi runs the same ClinicService in the browser and saves to localStorage,
//    so the public demo works on static hosting with no server. It is always labelled as a demo.
import { ClinicService } from "../data/clinicService.ts";
import { buildDemoSnapshot, demoHash, demoVerify } from "../data/demoClinicData.ts";
import { MemoryClinicStore } from "../data/memoryClinicStore.ts";
import type { ClinicSnapshot } from "../data/memoryClinicStore.ts";
import { buildPath, OPS, runOp } from "../data/operations.ts";
import type { OpInput, OpName, OpOutput } from "../data/operations.ts";
import type { BookingReceipt, PublicAppointment } from "../data/service.ts";
import { nowFromDate } from "../domain/time.ts";
import { DomainError } from "../domain/types.ts";
import type { BookingInput, Clinic, ISODate, Slot, StaffUser } from "../domain/types.ts";

export type PublicClinic = Omit<Clinic, "minLeadMin">;

export interface Api {
  readonly mode: "demo" | "live";
  /** The clinic's current calendar date, from the same clock the rules use. */
  today(): ISODate;
  /** Minutes since midnight on the same clock. */
  minuteNow(): number;
  // public, for patients
  clinic(): Promise<PublicClinic>;
  slots(serviceId: string, date: ISODate, practitionerId?: string): Promise<Slot[]>;
  book(input: BookingInput): Promise<BookingReceipt>;
  lookup(id: string, code: string): Promise<PublicAppointment>;
  cancel(id: string, code: string): Promise<PublicAppointment>;
  // staff
  login(email: string, password: string): Promise<StaffUser>;
  logout(): Promise<void>;
  /** The signed-in user after a page reload, or null. */
  restore(): Promise<StaffUser | null>;
  call<K extends OpName>(op: K, ...input: keyof OpInput<K> extends never ? [] : [OpInput<K>]): Promise<OpOutput<K>>;
}

export class ApiError extends Error {
  readonly code: string;
  readonly field: string | undefined;
  readonly status: number;
  constructor(code: string, message: string, status: number, field?: string) {
    super(message);
    this.code = code;
    this.status = status;
    this.field = field;
  }
}

const SESSION_KEY = "clinicflow-session";

function sessionStore(): Storage | null {
  return typeof sessionStorage === "undefined" ? null : sessionStorage;
}

// ---------------------------------------------------------------------------
export class HttpApi implements Api {
  readonly mode = "live" as const;
  private token: string | null;
  private readonly base: string;
  private readonly session: Storage | null;

  constructor(base: string, session: Storage | null = sessionStore()) {
    this.base = base.replace(/\/$/, "");
    this.session = session;
    // Kept for the browser tab only (sessionStorage), never in localStorage.
    this.token = session?.getItem(SESSION_KEY) ?? null;
  }

  today(): ISODate { return nowFromDate(new Date()).date; }
  minuteNow(): number { return nowFromDate(new Date()).minute; }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError("network", "Cannot reach the clinic server. Check your connection and try again.", 0);
    }
    const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string; field?: string } };
    if (!res.ok) {
      const e = data.error ?? { code: "http_" + res.status, message: "Unexpected server error." };
      if (res.status === 401) this.setToken(null);
      throw new ApiError(e.code, e.message, res.status, e.field);
    }
    return data as T;
  }

  private setToken(t: string | null) {
    this.token = t;
    if (t) this.session?.setItem(SESSION_KEY, t);
    else this.session?.removeItem(SESSION_KEY);
  }

  clinic() { return this.req<PublicClinic>("GET", "/api/clinic"); }
  async slots(serviceId: string, date: ISODate, practitionerId?: string) {
    const q = new URLSearchParams({ serviceId, date, ...(practitionerId ? { practitionerId } : {}) });
    return (await this.req<{ slots: Slot[] }>("GET", `/api/slots?${q}`)).slots;
  }
  book(input: BookingInput) { return this.req<BookingReceipt>("POST", "/api/appointments", input); }
  async lookup(id: string, code: string) {
    return (await this.req<{ appointment: PublicAppointment }>("POST", `/api/appointments/${encodeURIComponent(id)}/lookup`, { code })).appointment;
  }
  async cancel(id: string, code: string) {
    return (await this.req<{ appointment: PublicAppointment }>("POST", `/api/appointments/${encodeURIComponent(id)}/cancel`, { code })).appointment;
  }
  async login(email: string, password: string) {
    const r = await this.req<{ token: string; user: StaffUser }>("POST", "/api/auth/login", { email, password });
    this.setToken(r.token);
    return r.user;
  }
  async logout() {
    if (this.token) await this.req("POST", "/api/auth/logout").catch(() => undefined);
    this.setToken(null);
  }
  async restore() {
    if (!this.token) return null;
    try { return (await this.call("me")).user; } catch { return null; }
  }
  call<K extends OpName>(op: K, ...args: keyof OpInput<K> extends never ? [] : [OpInput<K>]): Promise<OpOutput<K>> {
    const input = (args[0] ?? {}) as Record<string, unknown>;
    const { path, rest } = buildPath(op, input);
    const spec = OPS[op];
    if (spec.method === "GET") {
      const q = new URLSearchParams(Object.entries(rest).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
      return this.req("GET", q.size ? `${path}?${q}` : path);
    }
    return this.req(spec.method, path, rest);
  }
}

// ---------------------------------------------------------------------------
export const DEMO_STORAGE_KEY = "clinicflow-demo-v2";

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

interface SavedDemo { builtFor: ISODate; data: ClinicSnapshot }

export class DemoApi implements Api {
  readonly mode = "demo" as const;
  private readonly clock: () => Date;
  readonly svc: ClinicService;
  private actorId: string | null;
  private readonly session: Storage | null;

  constructor(
    storage: Storage | null = typeof localStorage === "undefined" ? null : localStorage,
    clock: () => Date = () => new Date(),
    session: Storage | null = sessionStore(),
  ) {
    this.clock = clock;
    this.session = session;
    const now = () => nowFromDate(clock());
    const today = now().date;
    storage?.removeItem("clinicflow-demo-v1"); // v1 demo data has no patients or invoices
    let saved: SavedDemo | null = null;
    try {
      const raw = storage?.getItem(DEMO_STORAGE_KEY);
      if (raw) saved = JSON.parse(raw) as SavedDemo;
    } catch {
      saved = null; // corrupt data: start fresh
    }
    // The sample clinic is rebuilt each day, so "today" always has a full agenda.
    const data = saved && saved.builtFor === today && saved.data.version === 2 ? saved.data : buildDemoSnapshot(now());
    const store = new MemoryClinicStore(data, (snap) => {
      try { storage?.setItem(DEMO_STORAGE_KEY, JSON.stringify({ builtFor: today, data: snap } satisfies SavedDemo)); } catch { /* storage full or blocked: keep in memory */ }
    });
    if (!saved || saved.data !== data) store.transaction(() => undefined); // persist the fresh build
    let n = 0;
    this.svc = new ClinicService({
      store, now,
      newId: () => `${Date.now().toString(36)}${(++n).toString(36)}${crypto.randomUUID().slice(0, 4)}`,
      newCode: randomCode, timestamp: () => clock().toISOString(),
      hashPassword: demoHash, verifyPassword: demoVerify,
    });
    this.actorId = session?.getItem(SESSION_KEY) ?? null;
  }

  today(): ISODate { return nowFromDate(this.clock()).date; }
  minuteNow(): number { return nowFromDate(this.clock()).minute; }

  private run<T>(fn: () => T | Promise<T>): Promise<T> {
    try {
      return Promise.resolve(fn()).catch((e: unknown) => { throw this.wrap(e); });
    } catch (e) {
      return Promise.reject(this.wrap(e));
    }
  }

  private wrap(e: unknown): unknown {
    if (e instanceof DomainError) {
      const status = e.code === "unauthorized" ? 401 : e.code === "forbidden" ? 403 : 400;
      return new ApiError(e.code, e.message, status, e.field);
    }
    return e;
  }

  private actor(): StaffUser {
    const u = this.actorId ? this.svc.currentUser(this.actorId) : null;
    if (!u) throw new DomainError("unauthorized", "Sign in as clinic staff first.");
    return u;
  }

  clinic() {
    return this.run(() => {
      const { minLeadMin: _x, practitioners, services, ...pub } = this.svc.clinic();
      void _x;
      return { ...pub, practitioners: practitioners.filter((p) => p.active !== false), services: services.filter((s) => s.active !== false) };
    });
  }
  slots(serviceId: string, date: ISODate, practitionerId?: string) { return this.run(() => this.svc.booking.slots(serviceId, date, practitionerId)); }
  book(input: BookingInput) { return this.run(() => this.svc.booking.book(input)); }
  lookup(id: string, code: string) { return this.run(() => this.svc.booking.findForPatient(id.trim(), code.trim())); }
  cancel(id: string, code: string) { return this.run(() => this.svc.booking.cancelByPatient(id.trim(), code.trim())); }

  login(email: string, password: string) {
    return this.run(() => {
      // Demo only: the accounts and passwords are published on the sign-in page. The real API uses scrypt.
      const u = this.svc.authenticate(email, password);
      if (!u) throw new DomainError("invalid_credentials", "E-mail or password is incorrect.");
      this.actorId = u.id;
      this.session?.setItem(SESSION_KEY, u.id);
      return u;
    });
  }
  logout() {
    this.actorId = null;
    this.session?.removeItem(SESSION_KEY);
    return Promise.resolve();
  }
  restore() {
    return Promise.resolve(this.actorId ? this.svc.currentUser(this.actorId) : null);
  }
  call<K extends OpName>(op: K, ...args: keyof OpInput<K> extends never ? [] : [OpInput<K>]): Promise<OpOutput<K>> {
    // JSON round-trip, so the demo behaves like the network: no shared object references.
    const input = JSON.parse(JSON.stringify(args[0] ?? {})) as OpInput<K>;
    return this.run(async () => JSON.parse(JSON.stringify(await runOp(op, { svc: this.svc, actor: this.actor() }, input))) as OpOutput<K>);
  }

  /** Clears the browser copy; the next load rebuilds the sample clinic. */
  static reset(storage: Storage = localStorage): void {
    storage.removeItem(DEMO_STORAGE_KEY);
    sessionStore()?.removeItem(SESSION_KEY);
  }
}

export function createApi(): Api {
  const url = import.meta.env.VITE_API_URL as string | undefined;
  return url ? new HttpApi(url) : new DemoApi();
}
