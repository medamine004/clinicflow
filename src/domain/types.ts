// Core types shared by the browser demo, the REST API and the tests.
// Dates are clinic-local calendar dates ("YYYY-MM-DD"); times are minutes after midnight.

export type ISODate = string;

export interface Service {
  id: string;
  name: string;
  durationMin: number;
  priceCents: number;
  /** Practitioners who can perform this service. */
  practitionerIds: string[];
}

export interface WorkingBlock {
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  startMin: number;
  endMin: number;
}

export interface Practitioner {
  id: string;
  name: string;
  title: string;
  hours: WorkingBlock[];
}

export interface Clinic {
  name: string;
  timezoneLabel: string;
  slotStepMin: number;
  /** Minimum notice before an appointment can be booked online. */
  minLeadMin: number;
  /** How far ahead patients can book. */
  maxDaysAhead: number;
  /** Patients may cancel online up to this many minutes before the start. */
  cancelCutoffMin: number;
  services: Service[];
  practitioners: Practitioner[];
}

export type AppointmentStatus = "booked" | "cancelled" | "completed" | "no_show";

export interface Appointment {
  id: string;
  serviceId: string;
  practitionerId: string;
  date: ISODate;
  startMin: number;
  endMin: number;
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  note: string;
  status: AppointmentStatus;
  createdAt: string;
  /** Secret given to the patient so they can cancel their own booking. */
  cancelCode: string;
}

export interface Slot {
  practitionerId: string;
  startMin: number;
  endMin: number;
}

export interface Now {
  date: ISODate;
  minute: number;
}

export interface BookingInput {
  serviceId: string;
  practitionerId: string;
  date: ISODate;
  startMin: number;
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  note?: string;
}

export type Role = "admin" | "reception";

export interface StaffUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

/** Error with a stable machine-readable code, shown to users via a message table. */
export class DomainError extends Error {
  readonly code: string;
  readonly field: string | undefined;
  constructor(code: string, message: string, field?: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.field = field;
  }
}
