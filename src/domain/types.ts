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
  /** Inactive services stay on old invoices but cannot be booked. */
  active?: boolean;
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
  /** Inactive practitioners keep their history but cannot be booked. */
  active?: boolean;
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
  /** Patient record this appointment belongs to (v2). */
  patientId?: string;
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

export type Role = "admin" | "reception" | "practitioner";

export interface StaffUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Set for role "practitioner": the practitioner this login belongs to. */
  practitionerId?: string;
  active?: boolean;
}

export interface ClinicSettings {
  name: string;
  timezoneLabel: string;
  slotStepMin: number;
  minLeadMin: number;
  maxDaysAhead: number;
  cancelCutoffMin: number;
  currency: string;
  invoicePrefix: string;
  /** Hours before an appointment when a reminder is due. */
  reminderLeadHours: number;
}

export interface Patient {
  id: string;
  fullName: string;
  phone: string;
  email: string;
  birthDate: string;
  /** Patient agreed to receive reminders. Without consent no reminder is queued. */
  consentReminders: boolean;
  createdAt: string;
}

export interface ClinicalNote {
  id: string;
  patientId: string;
  practitionerId: string;
  authorId: string;
  text: string;
  createdAt: string;
}

export interface InvoiceLine {
  description: string;
  amountCents: number;
}

export type InvoiceStatus = "issued" | "paid" | "void";

export interface Invoice {
  id: string;
  number: string;
  appointmentId: string;
  patientId: string;
  lines: InvoiceLine[];
  totalCents: number;
  status: InvoiceStatus;
  issuedAt: string;
  paidAt: string | null;
  paymentMethod: string | null;
}

export type ReminderStatus = "queued" | "not_sent_no_provider" | "sent" | "cancelled";

export interface Reminder {
  id: string;
  appointmentId: string;
  channel: "sms" | "email";
  to: string;
  dueAt: string;
  body: string;
  status: ReminderStatus;
  updatedAt: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  entity: string;
  entityId: string;
  detail: string;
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
