import type { Appointment, ISODate } from "../domain/types.ts";
import type { AppointmentStore } from "./service.ts";

/**
 * In-memory store with an optional persistence hook.
 * The browser demo persists to localStorage; tests use it without persistence.
 * JavaScript runs one task at a time, so a transaction is simply a snapshot + rollback on error.
 */
export class MemoryStore implements AppointmentStore {
  private rows: Map<string, Appointment>;
  private readonly persist: ((rows: Appointment[]) => void) | undefined;

  constructor(initial: Appointment[] = [], persist?: (rows: Appointment[]) => void) {
    this.rows = new Map(initial.map((a) => [a.id, { ...a }]));
    this.persist = persist;
  }

  listByDate(date: ISODate): Appointment[] {
    return [...this.rows.values()].filter((a) => a.date === date).map((a) => ({ ...a }));
  }

  get(id: string): Appointment | undefined {
    const a = this.rows.get(id);
    return a ? { ...a } : undefined;
  }

  insert(a: Appointment): void {
    if (this.rows.has(a.id)) throw new Error(`Duplicate id ${a.id}`);
    this.rows.set(a.id, { ...a });
  }

  setStatus(id: string, status: Appointment["status"]): void {
    const a = this.rows.get(id);
    if (!a) throw new Error(`Unknown id ${id}`);
    a.status = status;
  }

  all(): Appointment[] {
    return [...this.rows.values()].map((a) => ({ ...a }));
  }

  transaction<T>(fn: () => T): T {
    const snapshot = new Map([...this.rows].map(([k, v]) => [k, { ...v }]));
    try {
      const result = fn();
      this.persist?.(this.all());
      return result;
    } catch (e) {
      this.rows = snapshot;
      throw e;
    }
  }
}
