import { describe, expect, it } from "vitest";
import { assertCanCancel, assertCanSetOutcome, availableSlots, dayStats, prepareBooking, validatePatient } from "./scheduling.ts";
import { demoClinic } from "./seed.ts";
import { addDays, formatTime, isValidDate, parseTime, weekdayOf } from "./time.ts";
import { DomainError } from "./types.ts";
import type { Appointment, BookingInput, Now } from "./types.ts";

// 2027-01-04 is a Monday.
const MONDAY = "2027-01-04";
const SUNDAY = "2027-01-03";
const now: Now = { date: "2027-01-01", minute: 600 };

const appt = (over: Partial<Appointment>): Appointment => ({
  id: "a1", serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540, endMin: 560,
  patientName: "Test Patient", patientPhone: "+216 20 000 000", patientEmail: "", note: "",
  status: "booked", createdAt: "2027-01-01T10:00:00Z", cancelCode: "c", ...over,
});

const input = (over: Partial<BookingInput> = {}): BookingInput => ({
  serviceId: "s-consult", practitionerId: "p-sara", date: MONDAY, startMin: 540,
  patientName: "Amira Ben Salah", patientPhone: "+216 20 123 456", patientEmail: "", ...over,
});

const code = (fn: () => unknown): string => {
  try { fn(); } catch (e) { if (e instanceof DomainError) return e.code; throw e; }
  return "no error";
};

describe("time helpers", () => {
  it("validates calendar dates including leap years", () => {
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2027-02-29")).toBe(false);
    expect(isValidDate("2027-13-01")).toBe(false);
    expect(isValidDate("27-01-01")).toBe(false);
  });
  it("computes weekdays independent of the machine's time zone", () => {
    expect(weekdayOf(MONDAY)).toBe(1);
    expect(weekdayOf(SUNDAY)).toBe(0);
  });
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
  it("formats and parses times", () => {
    expect(formatTime(545)).toBe("09:05");
    expect(parseTime("17:30")).toBe(1050);
    expect(() => parseTime("24:00")).toThrow(RangeError);
  });
});

describe("availableSlots", () => {
  it("offers slots only inside working blocks, stepping by the clinic interval", () => {
    const slots = availableSlots(demoClinic, [], "s-consult", MONDAY, now);
    expect(slots[0]).toEqual({ practitionerId: "p-sara", startMin: 540, endMin: 560 });
    // last morning slot must end by 13:00, first afternoon slot starts at 14:00
    expect(slots.some((s) => s.startMin === 750)).toBe(true);
    expect(slots.some((s) => s.startMin === 765)).toBe(false);
    expect(slots.some((s) => s.startMin > 750 && s.startMin < 840)).toBe(false);
    expect(slots.every((s) => s.startMin % 15 === 0)).toBe(true);
  });

  it("returns nothing on a day the practitioner does not work", () => {
    expect(availableSlots(demoClinic, [], "s-consult", SUNDAY, now)).toEqual([]);
  });

  it("removes slots that overlap a booked appointment but keeps cancelled ones free", () => {
    const busy = [appt({ startMin: 600, endMin: 645 })];
    const slots = availableSlots(demoClinic, busy, "s-consult", MONDAY, now);
    expect(slots.some((s) => s.startMin === 585)).toBe(false); // 09:45-10:05 overlaps 10:00
    expect(slots.some((s) => s.startMin === 630)).toBe(false);
    expect(slots.some((s) => s.startMin === 645)).toBe(true);
    const freed = availableSlots(demoClinic, [appt({ startMin: 600, endMin: 645, status: "cancelled" })], "s-consult", MONDAY, now);
    expect(freed.some((s) => s.startMin === 600)).toBe(true);
  });

  it("enforces the minimum booking notice on the current day", () => {
    const today: Now = { date: MONDAY, minute: 600 }; // 10:00, lead time 60 min
    const slots = availableSlots(demoClinic, [], "s-consult", MONDAY, today);
    expect(slots[0]!.startMin).toBe(660);
  });

  it("refuses dates in the past or beyond the booking window", () => {
    expect(availableSlots(demoClinic, [], "s-consult", "2026-12-28", now)).toEqual([]);
    expect(availableSlots(demoClinic, [], "s-consult", addDays(now.date, 61), now)).toEqual([]);
  });

  it("merges practitioners when several offer the service, sorted by time", () => {
    const slots = availableSlots(demoClinic, [], "s-followup", MONDAY, now);
    expect(new Set(slots.map((s) => s.practitionerId))).toEqual(new Set(["p-sara", "p-youssef"]));
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.startMin).toBeGreaterThanOrEqual(slots[i - 1]!.startMin);
  });

  it("throws for an unknown service", () => {
    expect(code(() => availableSlots(demoClinic, [], "nope", MONDAY, now))).toBe("service_not_found");
  });
});

describe("validatePatient", () => {
  it("normalises whitespace and lower-cases e-mail", () => {
    expect(validatePatient({ patientName: "  Amira   Ben  Salah ", patientPhone: "", patientEmail: " A@Example.COM " }))
      .toEqual({ patientName: "Amira Ben Salah", patientPhone: "", patientEmail: "a@example.com", note: "" });
  });
  it("accepts Arabic and accented names", () => {
    expect(() => validatePatient({ patientName: "أميرة بن صالح", patientPhone: "+21620123456", patientEmail: "" })).not.toThrow();
    expect(() => validatePatient({ patientName: "Hélène O'Neil", patientPhone: "+33 6 12 34 56 78", patientEmail: "" })).not.toThrow();
  });
  it.each([
    [{ patientName: "A", patientPhone: "+21620123456", patientEmail: "" }, "invalid_name"],
    [{ patientName: "<script>", patientPhone: "+21620123456", patientEmail: "" }, "invalid_name"],
    [{ patientName: "Amira", patientPhone: "", patientEmail: "" }, "contact_required"],
    [{ patientName: "Amira", patientPhone: "12ab", patientEmail: "" }, "invalid_phone"],
    [{ patientName: "Amira", patientPhone: "", patientEmail: "not-an-email" }, "invalid_email"],
    [{ patientName: "Amira", patientPhone: "+21620123456", patientEmail: "", note: "x".repeat(501) }, "note_too_long"],
  ])("rejects %j with %s", (p, expected) => {
    expect(code(() => validatePatient(p))).toBe(expected);
  });
});

describe("prepareBooking", () => {
  it("returns a normalised appointment for a free slot", () => {
    const r = prepareBooking(demoClinic, [], input(), now);
    expect(r).toMatchObject({ practitionerId: "p-sara", startMin: 540, endMin: 560, patientName: "Amira Ben Salah" });
  });
  it("refuses a slot already taken (double booking)", () => {
    expect(code(() => prepareBooking(demoClinic, [appt({})], input(), now))).toBe("slot_unavailable");
  });
  it("refuses a practitioner who does not offer the service", () => {
    expect(code(() => prepareBooking(demoClinic, [], input({ practitionerId: "p-lina" }), now))).toBe("practitioner_not_offering");
  });
  it("refuses a start time that is not on the slot grid", () => {
    expect(code(() => prepareBooking(demoClinic, [], input({ startMin: 541 }), now))).toBe("slot_unavailable");
  });
  it("refuses invalid and past dates", () => {
    expect(code(() => prepareBooking(demoClinic, [], input({ date: "2027-02-30" }), now))).toBe("invalid_date");
    expect(code(() => prepareBooking(demoClinic, [], input({ date: "2026-12-31" }), now))).toBe("date_in_past");
  });
});

describe("cancellation and outcomes", () => {
  it("lets a patient cancel before the cutoff but not after", () => {
    const a = appt({ startMin: 600 });
    expect(() => assertCanCancel(demoClinic, a, "patient", { date: MONDAY, minute: 479 })).not.toThrow();
    expect(code(() => assertCanCancel(demoClinic, a, "patient", { date: MONDAY, minute: 481 }))).toBe("cancel_too_late");
  });
  it("lets staff cancel late, but never twice", () => {
    expect(() => assertCanCancel(demoClinic, appt({}), "staff", { date: MONDAY, minute: 539 })).not.toThrow();
    expect(code(() => assertCanCancel(demoClinic, appt({ status: "cancelled" }), "staff", now))).toBe("not_cancellable");
  });
  it("allows completed / no-show only after the start time", () => {
    expect(code(() => assertCanSetOutcome(appt({}), "completed", { date: MONDAY, minute: 500 }))).toBe("not_started");
    expect(() => assertCanSetOutcome(appt({}), "no_show", { date: MONDAY, minute: 545 })).not.toThrow();
  });
});

describe("dayStats", () => {
  it("counts statuses and utilisation of working minutes", () => {
    const list = [appt({ id: "1" }), appt({ id: "2", startMin: 600, endMin: 660, status: "completed" }), appt({ id: "3", status: "cancelled" })];
    const s = dayStats(demoClinic, list, MONDAY);
    expect(s).toMatchObject({ booked: 1, completed: 1, cancelled: 1, noShow: 0 });
    // Monday capacity: Sara 420 + Youssef 360 = 780 min; used 20 + 60 = 80
    expect(s.utilisation).toBeCloseTo(80 / 780, 5);
  });
});
