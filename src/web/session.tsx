import { createContext, useContext } from "react";
import type { Permission } from "../domain/permissions.ts";
import type { Clinic, ClinicSettings, StaffUser } from "../domain/types.ts";
import type { Api } from "./api.ts";

export interface Session {
  api: Api;
  user: StaffUser;
  permissions: Permission[];
  clinic: Clinic & ClinicSettings;
  can: (p: Permission) => boolean;
  /** Re-reads the user and clinic configuration (after settings or profile changes). */
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const SessionCtx = createContext<Session | null>(null);
export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside the staff app");
  return s;
}

export function practitionerName(clinic: Clinic, id: string): string {
  return clinic.practitioners.find((p) => p.id === id)?.name ?? "Unknown practitioner";
}
export function serviceName(clinic: Clinic, id: string): string {
  return clinic.services.find((s) => s.id === id)?.name ?? "Unknown service";
}
