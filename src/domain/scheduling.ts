import { absoluteMinute, daysBetween, isValidDate, overlaps, weekdayOf } from "./time.ts";
import { DomainError } from "./types.ts";
import type { Appointment, BookingInput, Clinic, ISODate, Now, Practitioner, Service, Slot } from "./types.ts";

export function findService(clinic: Clinic, id: string): Service {
  const s = clinic.services.find((x) => x.id === id);
  if (!s) throw new DomainError("service_not_found", "This service does not exist.", "serviceId");
  return s;
}

export function findPractitioner(clinic: Clinic, id: string): Practitioner {
  const p = clinic.practitioners.find((x) => x.id === id);
  if (!p) throw new DomainError("practitioner_not_found", "This practitioner does not exist.", "practitionerId");
  return p;
}

/** Appointments that still occupy time (cancelled ones free their slot). */
function blocking(appointments: Appointment[], practitionerId: string, date: ISODate): Appointment[] {
  return appointments.filter((a) => a.practitionerId === practitionerId && a.date === date && a.status !== "cancelled");
}

/** Checks that a date is inside the bookable window. Returns an error code or null. */
export function dateWindowError(clinic: Clinic, date: ISODate, now: Now): string | null {
  if (!isValidDate(date)) return "invalid_date";
  const ahead = daysBetween(now.date, date);
  if (ahead < 0) return "date_in_past";
  if (ahead > clinic.maxDaysAhead) return "date_too_far";
  return null;
}

/**
 * Free start times for one service on one date.
 * A slot is offered when it fits entirely inside one working block of a practitioner who
 * performs the service, does not overlap a non-cancelled appointment, and respects the
 * minimum booking notice.
 */
export function availableSlots(
  clinic: Clinic,
  appointments: Appointment[],
  serviceId: string,
  date: ISODate,
  now: Now,
  practitionerId?: string,
): Slot[] {
  const service = findService(clinic, serviceId);
  if (service.active === false) return [];
  if (dateWindowError(clinic, date, now)) return [];
  const weekday = weekdayOf(date);
  const earliest = absoluteMinute(now.date, now.minute) + clinic.minLeadMin;
  const ids = practitionerId ? [practitionerId] : service.practitionerIds;
  const slots: Slot[] = [];

  for (const pid of ids) {
    if (!service.practitionerIds.includes(pid)) continue;
    const prac = findPractitioner(clinic, pid);
    if (prac.active === false) continue;
    const busy = blocking(appointments, pid, date);
    for (const block of prac.hours.filter((h) => h.weekday === weekday)) {
      for (let start = block.startMin; start + service.durationMin <= block.endMin; start += clinic.slotStepMin) {
        const end = start + service.durationMin;
        if (absoluteMinute(date, start) < earliest) continue;
        if (busy.some((a) => overlaps(start, end, a.startMin, a.endMin))) continue;
        slots.push({ practitionerId: pid, startMin: start, endMin: end });
      }
    }
  }
  return slots.sort((a, b) => a.startMin - b.startMin || a.practitionerId.localeCompare(b.practitionerId));
}

export const NAME_RE = /^[\p{L}][\p{L}\p{M}' .-]{1,79}$/u;
export const PHONE_RE = /^\+?[0-9][0-9 ]{6,18}[0-9]$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface NormalizedPatient {
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  note: string;
}

/** Validates and normalises patient details. Throws DomainError with the offending field. */
export function validatePatient(input: Pick<BookingInput, "patientName" | "patientPhone" | "patientEmail" | "note">): NormalizedPatient {
  const patientName = (input.patientName ?? "").trim().replace(/\s+/g, " ");
  const patientPhone = (input.patientPhone ?? "").trim().replace(/\s+/g, " ");
  const patientEmail = (input.patientEmail ?? "").trim().toLowerCase();
  const note = (input.note ?? "").trim();

  if (!NAME_RE.test(patientName)) throw new DomainError("invalid_name", "Enter the patient's full name (2 to 80 letters).", "patientName");
  if (!patientPhone && !patientEmail) throw new DomainError("contact_required", "Enter a phone number or an e-mail address.", "patientPhone");
  if (patientPhone && !PHONE_RE.test(patientPhone)) throw new DomainError("invalid_phone", "Enter a valid phone number, for example +216 20 123 456.", "patientPhone");
  if (patientEmail && (patientEmail.length > 254 || !EMAIL_RE.test(patientEmail))) throw new DomainError("invalid_email", "Enter a valid e-mail address.", "patientEmail");
  if (note.length > 500) throw new DomainError("note_too_long", "The note can be at most 500 characters.", "note");
  return { patientName, patientPhone, patientEmail, note };
}

/**
 * Validates a booking request against the clinic rules and current appointments.
 * Returns the appointment fields to store; the caller adds id, timestamps and cancel code.
 */
export function prepareBooking(
  clinic: Clinic,
  appointments: Appointment[],
  input: BookingInput,
  now: Now,
): Omit<Appointment, "id" | "createdAt" | "cancelCode" | "status"> {
  const service = findService(clinic, input.serviceId);
  findPractitioner(clinic, input.practitionerId);
  if (!service.practitionerIds.includes(input.practitionerId)) {
    throw new DomainError("practitioner_not_offering", "This practitioner does not offer this service.", "practitionerId");
  }
  const windowErr = dateWindowError(clinic, input.date, now);
  if (windowErr) throw new DomainError(windowErr, "This date cannot be booked.", "date");
  if (!Number.isInteger(input.startMin)) throw new DomainError("invalid_time", "Invalid start time.", "startMin");

  const patient = validatePatient(input);
  const free = availableSlots(clinic, appointments, input.serviceId, input.date, now, input.practitionerId);
  if (!free.some((s) => s.startMin === input.startMin)) {
    throw new DomainError("slot_unavailable", "This time is no longer available. Please choose another slot.", "startMin");
  }
  return {
    serviceId: service.id,
    practitionerId: input.practitionerId,
    date: input.date,
    startMin: input.startMin,
    endMin: input.startMin + service.durationMin,
    ...patient,
  };
}

export type Actor = "patient" | "staff";

/** Patients may cancel only booked appointments and only before the cutoff; staff may cancel any booked one. */
export function assertCanCancel(clinic: Clinic, appt: Appointment, actor: Actor, now: Now): void {
  if (appt.status !== "booked") throw new DomainError("not_cancellable", "Only booked appointments can be cancelled.");
  if (actor === "staff") return;
  const minutesBefore = absoluteMinute(appt.date, appt.startMin) - absoluteMinute(now.date, now.minute);
  if (minutesBefore < clinic.cancelCutoffMin) {
    throw new DomainError("cancel_too_late", `Online cancellation closes ${clinic.cancelCutoffMin / 60} hours before the appointment. Please call the clinic.`);
  }
}

/** Staff may mark an appointment completed or no-show only once it has started. */
export function assertCanSetOutcome(appt: Appointment, status: "completed" | "no_show", now: Now): void {
  if (appt.status !== "booked") throw new DomainError("invalid_transition", "Only booked appointments can be updated.");
  if (absoluteMinute(appt.date, appt.startMin) > absoluteMinute(now.date, now.minute)) {
    throw new DomainError("not_started", `An appointment can be marked ${status === "completed" ? "completed" : "no-show"} only after it starts.`);
  }
}

export interface DayStats {
  booked: number;
  completed: number;
  noShow: number;
  cancelled: number;
  /** Booked + completed minutes as a share of working minutes, 0..1. */
  utilisation: number;
}

export function dayStats(clinic: Clinic, appointments: Appointment[], date: ISODate): DayStats {
  const day = appointments.filter((a) => a.date === date);
  const weekday = weekdayOf(date);
  const capacity = clinic.practitioners
    .flatMap((p) => p.hours.filter((h) => h.weekday === weekday))
    .reduce((sum, h) => sum + (h.endMin - h.startMin), 0);
  const used = day.filter((a) => a.status === "booked" || a.status === "completed").reduce((s, a) => s + (a.endMin - a.startMin), 0);
  return {
    booked: day.filter((a) => a.status === "booked").length,
    completed: day.filter((a) => a.status === "completed").length,
    noShow: day.filter((a) => a.status === "no_show").length,
    cancelled: day.filter((a) => a.status === "cancelled").length,
    utilisation: capacity === 0 ? 0 : Math.min(1, used / capacity),
  };
}
