// One client interface, two implementations:
//  - HttpApi talks to the Node REST API (set VITE_API_URL at build time);
//  - DemoApi runs the same BookingService in the browser and saves to localStorage,
//    so the public demo works on static hosting with no server.
import type { DayStats } from "../domain/scheduling.ts";
import { demoClinic, DEMO_STAFF } from "../domain/seed.ts";
import { nowFromDate } from "../domain/time.ts";
import { DomainError } from "../domain/types.ts";
import type { Appointment, BookingInput, Clinic, ISODate, Slot, StaffUser } from "../domain/types.ts";
import { buildDemoAppointments } from "../data/demoData.ts";
import { MemoryStore } from "../data/memoryStore.ts";
import { BookingService } from "../data/service.ts";
import type { BookingReceipt, PublicAppointment } from "../data/service.ts";

export type PublicClinic = Omit<Clinic, "minLeadMin">;

export interface Api {
  readonly mode: "demo" | "live";
  /** The clinic's current calendar date, from the same clock the rules use. */
  today(): ISODate;
  clinic(): Promise<PublicClinic>;
  slots(serviceId: string, date: ISODate, practitionerId?: string): Promise<Slot[]>;
  book(input: BookingInput): Promise<BookingReceipt>;
  lookup(id: string, code: string): Promise<PublicAppointment>;
  cancel(id: string, code: string): Promise<PublicAppointment>;
  login(email: string, password: string): Promise<StaffUser>;
  logout(): Promise<void>;
  agenda(date: ISODate): Promise<{ appointments: PublicAppointment[]; stats: DayStats }>;
  setStatus(id: string, status: "cancelled" | "completed" | "no_show"): Promise<PublicAppointment>;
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

// ---------------------------------------------------------------------------
export class HttpApi implements Api {
  readonly mode = "live" as const;
  today(): ISODate { return nowFromDate(new Date()).date; }
  private token: string | null = null;
  private readonly base: string;
  constructor(base: string) {
    this.base = base.replace(/\/$/, "");
  }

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
      throw new ApiError(e.code, e.message, res.status, e.field);
    }
    return data as T;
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
    this.token = r.token;
    return r.user;
  }
  async logout() {
    if (this.token) await this.req("POST", "/api/auth/logout").catch(() => undefined);
    this.token = null;
  }
  agenda(date: ISODate) { return this.req<{ appointments: PublicAppointment[]; stats: DayStats }>("GET", `/api/staff/agenda?date=${date}`); }
  async setStatus(id: string, status: "cancelled" | "completed" | "no_show") {
    return (await this.req<{ appointment: PublicAppointment }>("POST", `/api/staff/appointments/${encodeURIComponent(id)}/status`, { status })).appointment;
  }
}

// ---------------------------------------------------------------------------
const STORAGE_KEY = "clinicflow-demo-v1";

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

export class DemoApi implements Api {
  readonly mode = "demo" as const;
  private readonly clock: () => Date;
  today(): ISODate { return nowFromDate(this.clock()).date; }
  private readonly service: BookingService;
  private readonly store: MemoryStore;
  private signedIn = false;

  constructor(storage: Storage | null = typeof localStorage === "undefined" ? null : localStorage, clock: () => Date = () => new Date()) {
    this.clock = clock;
    const now = () => nowFromDate(clock());
    let initial: Appointment[] | null = null;
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (raw) initial = JSON.parse(raw) as Appointment[];
    } catch {
      initial = null; // corrupt data: start fresh
    }
    this.store = new MemoryStore(initial ?? buildDemoAppointments(demoClinic, now()), (rows) => {
      try { storage?.setItem(STORAGE_KEY, JSON.stringify(rows)); } catch { /* storage full or blocked: keep in memory */ }
    });
    this.service = new BookingService({
      clinic: demoClinic, store: this.store, now,
      newId: () => crypto.randomUUID().slice(0, 8), newCode: randomCode, timestamp: () => clock().toISOString(),
    });
  }

  private run<T>(fn: () => T): Promise<T> {
    try {
      return Promise.resolve(fn());
    } catch (e) {
      if (e instanceof DomainError) return Promise.reject(new ApiError(e.code, e.message, 400, e.field));
      return Promise.reject(e);
    }
  }

  private requireStaff(): void {
    if (!this.signedIn) throw new DomainError("unauthorized", "Sign in as clinic staff first.");
  }

  clinic() {
    const { minLeadMin: _x, ...pub } = demoClinic;
    void _x;
    return Promise.resolve(pub);
  }
  slots(serviceId: string, date: ISODate, practitionerId?: string) { return this.run(() => this.service.slots(serviceId, date, practitionerId)); }
  book(input: BookingInput) { return this.run(() => this.service.book(input)); }
  lookup(id: string, code: string) { return this.run(() => this.service.findForPatient(id.trim(), code.trim())); }
  cancel(id: string, code: string) { return this.run(() => this.service.cancelByPatient(id.trim(), code.trim())); }
  login(email: string, password: string) {
    return this.run(() => {
      // Demo only: credentials are published on the page. The real API hashes passwords with scrypt.
      if (email.trim().toLowerCase() !== DEMO_STAFF.email || password !== DEMO_STAFF.password) {
        throw new DomainError("invalid_credentials", "E-mail or password is incorrect.");
      }
      this.signedIn = true;
      return { id: "demo-staff", email: DEMO_STAFF.email, name: DEMO_STAFF.name, role: "reception" as const };
    });
  }
  logout() { this.signedIn = false; return Promise.resolve(); }
  agenda(date: ISODate) { return this.run(() => { this.requireStaff(); return this.service.agenda(date); }); }
  setStatus(id: string, status: "cancelled" | "completed" | "no_show") {
    return this.run(() => {
      this.requireStaff();
      return status === "cancelled" ? this.service.cancelByStaff(id) : this.service.setOutcome(id, status);
    });
  }

  /** Clears the browser copy and rebuilds the sample agenda. */
  static reset(storage: Storage = localStorage): void {
    storage.removeItem(STORAGE_KEY);
  }
}

export function createApi(): Api {
  const url = import.meta.env.VITE_API_URL as string | undefined;
  return url ? new HttpApi(url) : new DemoApi();
}
