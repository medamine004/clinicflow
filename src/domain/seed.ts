import type { Clinic, WorkingBlock } from "./types.ts";

const weekdays = (days: number[], start: number, end: number): WorkingBlock[] =>
  days.map((weekday) => ({ weekday, startMin: start, endMin: end }));

/** Fictional demo clinic. Names are invented; no real people or businesses. */
export const demoClinic: Clinic = {
  name: "Cedar Family Clinic (demo)",
  timezoneLabel: "Clinic local time",
  slotStepMin: 15,
  minLeadMin: 60,
  maxDaysAhead: 60,
  cancelCutoffMin: 120,
  practitioners: [
    {
      id: "p-sara",
      name: "Dr. Sara Haddad",
      title: "General practitioner",
      // Mon-Fri 09:00-13:00 and 14:00-17:00
      hours: [...weekdays([1, 2, 3, 4, 5], 540, 780), ...weekdays([1, 2, 3, 4, 5], 840, 1020)],
    },
    {
      id: "p-youssef",
      name: "Dr. Youssef Mansour",
      title: "Dermatologist",
      // Mon, Wed, Thu 10:00-16:00; Sat 09:00-12:00
      hours: [...weekdays([1, 3, 4], 600, 960), ...weekdays([6], 540, 720)],
    },
    {
      id: "p-lina",
      name: "Lina Ferjani",
      title: "Physiotherapist",
      // Tue-Sat 08:30-14:30
      hours: weekdays([2, 3, 4, 5, 6], 510, 870),
    },
  ],
  services: [
    { id: "s-consult", name: "General consultation", durationMin: 20, priceCents: 5000, practitionerIds: ["p-sara"] },
    { id: "s-checkup", name: "Annual check-up", durationMin: 45, priceCents: 9000, practitionerIds: ["p-sara"] },
    { id: "s-derm", name: "Skin consultation", durationMin: 30, priceCents: 8000, practitionerIds: ["p-youssef"] },
    { id: "s-physio", name: "Physiotherapy session", durationMin: 60, priceCents: 7000, practitionerIds: ["p-lina"] },
    { id: "s-followup", name: "Follow-up visit", durationMin: 15, priceCents: 3000, practitionerIds: ["p-sara", "p-youssef"] },
  ],
};

export const DEMO_STAFF = {
  email: "reception@demo.clinicflow.test",
  password: "demo-reception-2026",
  name: "Demo Receptionist",
} as const;
