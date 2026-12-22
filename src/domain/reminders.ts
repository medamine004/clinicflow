import { absoluteMinute, formatTime } from "./time.ts";
import type { Appointment, ClinicSettings, Patient, Practitioner, Reminder, Service } from "./types.ts";

/** UTC-free minute index -> ISO-like timestamp in clinic local time (no zone suffix). */
export function localStamp(date: string, minute: number): string {
  return `${date}T${formatTime(minute)}`;
}

/**
 * Reminders that should exist now: booked appointments starting within the lead window,
 * for patients who consented, that do not already have a reminder.
 */
export function dueReminders(
  settings: ClinicSettings,
  appointments: Appointment[],
  patients: Map<string, Patient>,
  existing: Reminder[],
  now: { date: string; minute: number },
  names: { service: (id: string) => Service | undefined; practitioner: (id: string) => Practitioner | undefined },
): Omit<Reminder, "id" | "updatedAt">[] {
  const nowAbs = absoluteMinute(now.date, now.minute);
  const has = new Set(existing.map((r) => r.appointmentId));
  const out: Omit<Reminder, "id" | "updatedAt">[] = [];
  for (const a of appointments) {
    if (a.status !== "booked" || has.has(a.id) || !a.patientId) continue;
    const start = absoluteMinute(a.date, a.startMin);
    if (start <= nowAbs || start - nowAbs > settings.reminderLeadHours * 60) continue;
    const p = patients.get(a.patientId);
    if (!p || !p.consentReminders) continue;
    const channel = p.phone ? "sms" : "email";
    const to = p.phone || p.email;
    if (!to) continue;
    const svc = names.service(a.serviceId)?.name ?? "appointment";
    const who = names.practitioner(a.practitionerId)?.name ?? "";
    out.push({
      appointmentId: a.id,
      channel,
      to,
      dueAt: localStamp(a.date, Math.max(0, a.startMin - settings.reminderLeadHours * 60)),
      body: `${settings.name}: reminder of your ${svc.toLowerCase()} with ${who} on ${a.date} at ${formatTime(a.startMin)}. Reply or call to change it.`,
      status: "queued",
    });
  }
  return out;
}
