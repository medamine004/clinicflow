// Role-based permissions. Checked in the service layer, so the REST API and the demo enforce the same rules.
import { DomainError } from "./types.ts";
import type { Role, StaffUser } from "./types.ts";

export type Permission =
  | "agenda.read"            // see appointments (practitioners: their own only)
  | "appointments.manage"    // book, move, cancel for any practitioner
  | "appointments.outcome"   // mark completed / no-show (practitioners: their own)
  | "patients.read"          // contact details and visit history (practitioners: their own patients)
  | "patients.manage"        // create and edit patient records
  | "notes.read"             // clinical notes (practitioners: their own patients only)
  | "notes.write"
  | "billing.manage"
  | "reminders.manage"
  | "reports.read"
  | "audit.read"
  | "staff.manage"
  | "settings.manage";

const MATRIX: Record<Role, readonly Permission[]> = {
  admin: [
    "agenda.read", "appointments.manage", "appointments.outcome", "patients.read", "patients.manage",
    "billing.manage", "reminders.manage", "reports.read", "audit.read", "staff.manage", "settings.manage",
  ],
  reception: [
    "agenda.read", "appointments.manage", "appointments.outcome", "patients.read", "patients.manage",
    "billing.manage", "reminders.manage", "reports.read",
  ],
  // Clinical notes are visible to practitioners only. Admins and reception never see them.
  practitioner: ["agenda.read", "appointments.outcome", "patients.read", "notes.read", "notes.write"],
};

export function can(user: StaffUser | null | undefined, permission: Permission): boolean {
  if (!user || user.active === false) return false;
  return MATRIX[user.role].includes(permission);
}

export function authorize(user: StaffUser | null | undefined, permission: Permission): StaffUser {
  if (!user) throw new DomainError("unauthorized", "Sign in as clinic staff first.");
  if (!can(user, permission)) throw new DomainError("forbidden", "Your role does not allow this action.");
  return user;
}

/** Practitioners only work with their own appointments and patients. */
export function scopedPractitioner(user: StaffUser): string | null {
  return user.role === "practitioner" ? user.practitionerId ?? "__none__" : null;
}

export function permissionsOf(role: Role): readonly Permission[] {
  return MATRIX[role];
}

export const ROLE_LABEL: Record<Role, string> = { admin: "Administrator", reception: "Reception", practitioner: "Practitioner" };
