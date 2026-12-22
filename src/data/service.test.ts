import { describe, expect, it } from "vitest";
import { demoClinic } from "../domain/seed.ts";
import { DomainError } from "../domain/types.ts";
import type { Now } from "../domain/types.ts";
import { buildDemoAppointments } from "./demoData.ts";
import { MemoryStore } from "./memoryStore.ts";
import { BookingService } from "./service.ts";

const MONDAY = "2027-01-04";

function setup(now: Now = { date: "2027-01-01", minute: 600 }) {
  let n = 0;
  const saved: number[] = [];
  const store = new MemoryStore([], (rows) => saved.push(rows.length));
  const svc = new BookingService({
    clinic: demoClinic, store, now: () => now,
    newId: () => `id-${++n}`, newCode: () => `code-${n}`, timestamp: () => "2027-01-01T10:00:00Z",
  });
  return { svc, store, saved };
}

const input = { serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540, patientName: "Amira Ben Salah", patientPhone: "+21620123456", patientEmail: "" };

describe("BookingService with MemoryStore", () => {
  it("books, persists, and hides the cancel code from listings", () => {
    const { svc, saved } = setup();
    const r = svc.book(input);
    expect(r.cancelCode).toBe("code-1");
    expect(saved).toEqual([1]);
    expect(svc.agenda(MONDAY).appointments[0]).not.toHaveProperty("cancelCode");
  });

  it("rolls back and does not persist when a booking fails", () => {
    const { svc, store, saved } = setup();
    svc.book(input);
    expect(() => svc.book(input)).toThrow(DomainError);
    expect(store.all()).toHaveLength(1);
    expect(saved).toEqual([1]);
  });

  it("does not reveal whether a booking id exists when the code is wrong", () => {
    const { svc } = setup();
    const { appointment } = svc.book(input);
    const errA = (() => { try { svc.findForPatient(appointment.id, "bad"); } catch (e) { return (e as DomainError).code; } })();
    const errB = (() => { try { svc.findForPatient("missing", "bad"); } catch (e) { return (e as DomainError).code; } })();
    expect(errA).toBe("booking_not_found");
    expect(errB).toBe(errA);
  });

  it("frees the slot after a patient cancels", () => {
    const { svc } = setup();
    const r = svc.book(input);
    svc.cancelByPatient(r.appointment.id, r.cancelCode);
    expect(svc.slots("s-consult", MONDAY).some((s) => s.startMin === 540)).toBe(true);
  });
});

describe("demo data", () => {
  it("builds a non-overlapping agenda for five days that passes the clinic rules", () => {
    const list = buildDemoAppointments(demoClinic, { date: MONDAY, minute: 720 });
    expect(list.length).toBeGreaterThan(10);
    for (const a of list) {
      const clash = list.find((b) => b !== a && b.practitionerId === a.practitionerId && b.date === a.date && a.startMin < b.endMin && b.startMin < a.endMin);
      expect(clash).toBeUndefined();
    }
    // past appointments today are resolved, future ones are still booked
    expect(list.filter((a) => a.date === MONDAY && a.startMin < 720).every((a) => a.status !== "booked")).toBe(true);
  });
});
