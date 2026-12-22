import { addDays, daysBetween, weekdayOf } from "./time.ts";
import type { Appointment, Clinic, Invoice } from "./types.ts";

export interface DayPoint {
  date: string;
  booked: number;
  completed: number;
  noShow: number;
  cancelled: number;
  revenueCents: number;
}

export interface Report {
  days: DayPoint[];
  totals: { appointments: number; completed: number; noShow: number; cancelled: number; revenueCents: number; outstandingCents: number };
  /** Share of attended visits among those that reached their time (completed + no-show). */
  attendanceRate: number;
  byPractitioner: { practitionerId: string; name: string; completed: number; bookedMinutes: number; capacityMinutes: number; utilisation: number }[];
  byService: { serviceId: string; name: string; count: number; revenueCents: number }[];
}

export function buildReport(clinic: Clinic, appts: Appointment[], invoices: Invoice[], from: string, to: string): Report {
  const n = Math.max(0, Math.min(366, daysBetween(from, to) + 1));
  const dates = Array.from({ length: n }, (_, i) => addDays(from, i));
  const inRange = appts.filter((a) => a.date >= from && a.date <= to);
  const paid = invoices.filter((i) => i.status === "paid" && i.paidAt && i.paidAt.slice(0, 10) >= from && i.paidAt.slice(0, 10) <= to);

  const days: DayPoint[] = dates.map((date) => {
    const d = inRange.filter((a) => a.date === date);
    return {
      date,
      booked: d.filter((a) => a.status === "booked").length,
      completed: d.filter((a) => a.status === "completed").length,
      noShow: d.filter((a) => a.status === "no_show").length,
      cancelled: d.filter((a) => a.status === "cancelled").length,
      revenueCents: paid.filter((i) => i.paidAt!.slice(0, 10) === date).reduce((s, i) => s + i.totalCents, 0),
    };
  });

  const completed = inRange.filter((a) => a.status === "completed").length;
  const noShow = inRange.filter((a) => a.status === "no_show").length;

  const byPractitioner = clinic.practitioners.map((p) => {
    const mine = inRange.filter((a) => a.practitionerId === p.id && (a.status === "booked" || a.status === "completed"));
    const capacity = dates.reduce((s, d) => s + p.hours.filter((h) => h.weekday === weekdayOf(d)).reduce((x, h) => x + h.endMin - h.startMin, 0), 0);
    const booked = mine.reduce((s, a) => s + a.endMin - a.startMin, 0);
    return {
      practitionerId: p.id, name: p.name, completed: mine.filter((a) => a.status === "completed").length,
      bookedMinutes: booked, capacityMinutes: capacity, utilisation: capacity ? Math.min(1, booked / capacity) : 0,
    };
  });

  const byService = clinic.services.map((s) => ({
    serviceId: s.id, name: s.name,
    count: inRange.filter((a) => a.serviceId === s.id && a.status !== "cancelled").length,
    revenueCents: paid.filter((i) => inRange.some((a) => a.id === i.appointmentId && a.serviceId === s.id)).reduce((x, i) => x + i.totalCents, 0),
  }));

  return {
    days,
    totals: {
      appointments: inRange.length, completed, noShow,
      cancelled: inRange.filter((a) => a.status === "cancelled").length,
      revenueCents: paid.reduce((s, i) => s + i.totalCents, 0),
      outstandingCents: invoices.filter((i) => i.status === "issued").reduce((s, i) => s + i.totalCents, 0),
    },
    attendanceRate: completed + noShow ? completed / (completed + noShow) : 1,
    byPractitioner,
    byService,
  };
}
