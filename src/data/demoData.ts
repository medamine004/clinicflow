import { availableSlots } from "../domain/scheduling.ts";
import { addDays } from "../domain/time.ts";
import type { Appointment, Clinic, Now } from "../domain/types.ts";

// Fictional patients for the demo agenda. Not real people.
const PATIENTS = [
  "Amira Ben Salah", "Karim Trabelsi", "Nour Gharbi", "Yassine Jaziri", "Salma Bouaziz",
  "Omar Chaabane", "Leila Mejri", "Hedi Sassi", "Rim Khelifi", "Walid Hammami",
];

/**
 * Builds a believable agenda around "today" so the staff view is never empty.
 * Deterministic for a given date: the same seed always produces the same bookings.
 */
export function buildDemoAppointments(clinic: Clinic, today: Now): Appointment[] {
  const out: Appointment[] = [];
  let n = 0;
  // Book from the start of the day, ignoring lead time, so today's past slots are filled too.
  const startOfDay: Now = { date: today.date, minute: -clinic.minLeadMin };
  for (let day = 0; day < 5; day++) {
    const date = addDays(today.date, day);
    for (const service of clinic.services) {
      const slots = availableSlots(clinic, out, service.id, date, startOfDay);
      // take every 4th slot, at most 3 per service per day
      for (const slot of slots.filter((_, i) => i % 4 === (n % 4)).slice(0, 3)) {
        n++;
        const past = day === 0 && slot.startMin < today.minute;
        out.push({
          id: `demo-${n}`,
          serviceId: service.id,
          practitionerId: slot.practitionerId,
          date,
          startMin: slot.startMin,
          endMin: slot.endMin,
          patientName: PATIENTS[n % PATIENTS.length]!,
          patientPhone: `+216 20 000 ${String(100 + n).padStart(3, "0")}`,
          patientEmail: "",
          note: "",
          status: past ? (n % 5 === 0 ? "no_show" : "completed") : "booked",
          createdAt: `${today.date}T08:00:00.000Z`,
          cancelCode: `DEMO${n}`,
        });
      }
    }
  }
  return out;
}
