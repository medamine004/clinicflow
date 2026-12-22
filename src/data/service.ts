// Application service: the one place where clinic rules meet storage.
// Used unchanged by the REST API (SQLite store) and the browser demo (localStorage store).

import { assertCanCancel, assertCanSetOutcome, availableSlots, dayStats, prepareBooking } from "../domain/scheduling.ts";
import type { DayStats } from "../domain/scheduling.ts";
import { DomainError } from "../domain/types.ts";
import type { Appointment, BookingInput, Clinic, ISODate, Now, Slot } from "../domain/types.ts";

export interface AppointmentStore {
  listByDate(date: ISODate): Appointment[];
  get(id: string): Appointment | undefined;
  insert(a: Appointment): void;
  setStatus(id: string, status: Appointment["status"]): void;
  /** Runs fn atomically, so two bookings cannot take the same slot. */
  transaction<T>(fn: () => T): T;
}

export interface ServiceDeps {
  /** A fixed clinic, or a getter when the configuration can change (v2 settings). */
  clinic: Clinic | (() => Clinic);
  store: AppointmentStore;
  now: () => Now;
  newId: () => string;
  newCode: () => string;
  timestamp: () => string;
  /** v2: returns the patient record id for a new booking (finds or creates it). Runs inside the booking transaction. */
  linkPatient?: (p: { patientName: string; patientPhone: string; patientEmail: string }) => string;
}

/** What a patient sees after booking. The cancel code is returned once and never listed again. */
export interface BookingReceipt {
  appointment: PublicAppointment;
  cancelCode: string;
}

/** Appointment without the secret cancel code. */
export type PublicAppointment = Omit<Appointment, "cancelCode">;

export function toPublic(a: Appointment): PublicAppointment {
  const { cancelCode: _omit, ...rest } = a;
  void _omit;
  return rest;
}

/** Compares two secrets in constant time with respect to their content. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class BookingService {
  private readonly deps: ServiceDeps;
  constructor(deps: ServiceDeps) {
    this.deps = deps;
  }

  get clinic(): Clinic {
    const c = this.deps.clinic;
    return typeof c === "function" ? c() : c;
  }

  slots(serviceId: string, date: ISODate, practitionerId?: string): Slot[] {
    const appts = this.deps.store.listByDate(date);
    return availableSlots(this.clinic, appts, serviceId, date, this.deps.now(), practitionerId);
  }

  book(input: BookingInput): BookingReceipt {
    const { store } = this.deps;
    return store.transaction(() => {
      const clinic = this.clinic;
      // Re-read inside the transaction: the slot list the patient saw may be stale.
      const existing = store.listByDate(input.date);
      const fields = prepareBooking(clinic, existing, input, this.deps.now());
      const appointment: Appointment = {
        ...fields,
        id: this.deps.newId(),
        status: "booked",
        createdAt: this.deps.timestamp(),
        cancelCode: this.deps.newCode(),
      };
      if (this.deps.linkPatient) appointment.patientId = this.deps.linkPatient(fields);
      store.insert(appointment);
      return { appointment: toPublic(appointment), cancelCode: appointment.cancelCode };
    });
  }

  /** Patient self-service: look up a booking with its id and secret code. */
  findForPatient(id: string, code: string): PublicAppointment {
    const a = this.deps.store.get(id);
    // Same error for "no such id" and "wrong code" so ids cannot be probed.
    if (!a || !sameSecret(a.cancelCode, code)) throw new DomainError("booking_not_found", "No booking matches this reference and code.");
    return toPublic(a);
  }

  cancelByPatient(id: string, code: string): PublicAppointment {
    const { store } = this.deps;
    return store.transaction(() => {
      this.findForPatient(id, code);
      const a = store.get(id)!;
      assertCanCancel(this.clinic, a, "patient", this.deps.now());
      store.setStatus(id, "cancelled");
      return toPublic({ ...a, status: "cancelled" });
    });
  }

  cancelByStaff(id: string): PublicAppointment {
    const { store } = this.deps;
    return store.transaction(() => {
      const a = this.mustGet(id);
      assertCanCancel(this.clinic, a, "staff", this.deps.now());
      store.setStatus(id, "cancelled");
      return toPublic({ ...a, status: "cancelled" });
    });
  }

  setOutcome(id: string, status: "completed" | "no_show"): PublicAppointment {
    const { store } = this.deps;
    return store.transaction(() => {
      const a = this.mustGet(id);
      assertCanSetOutcome(a, status, this.deps.now());
      store.setStatus(id, status);
      return toPublic({ ...a, status });
    });
  }

  agenda(date: ISODate): { appointments: PublicAppointment[]; stats: DayStats } {
    const list = this.deps.store.listByDate(date).sort((a, b) => a.startMin - b.startMin || a.practitionerId.localeCompare(b.practitionerId));
    return { appointments: list.map(toPublic), stats: dayStats(this.clinic, list, date) };
  }

  private mustGet(id: string): Appointment {
    const a = this.deps.store.get(id);
    if (!a) throw new DomainError("appointment_not_found", "Appointment not found.");
    return a;
  }
}
