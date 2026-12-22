// Input validation with zod. Every staff write goes through one of these schemas,
// in the REST API and in the demo alike. Errors become DomainError("invalid_field", message, field).
import { z } from "zod";
import { isValidDate } from "./time.ts";
import { DomainError } from "./types.ts";
import { EMAIL_RE, NAME_RE, PHONE_RE } from "./scheduling.ts";

const squash = (s: string) => s.trim().replace(/\s+/g, " ");
const isoDate = z.string().refine(isValidDate, "Use the format YYYY-MM-DD.");
const id = z.string().min(1).max(64).regex(/^[\w-]+$/, "Invalid identifier.");

export const personName = z.string().transform(squash).refine((v) => NAME_RE.test(v), "Enter a full name (2 to 80 letters).");
export const phone = z.string().transform(squash).refine((v) => v === "" || PHONE_RE.test(v), "Enter a valid phone number, for example +216 20 123 456.");
export const email = z.string().transform((v) => v.trim().toLowerCase())
  .refine((v) => v === "" || (v.length <= 254 && EMAIL_RE.test(v)), "Enter a valid e-mail address.");

export const patientInput = z.object({
  fullName: personName,
  phone: phone.default(""),
  email: email.default(""),
  birthDate: z.union([z.literal(""), isoDate]).default(""),
  consentReminders: z.boolean().default(false),
}).refine((p) => p.phone || p.email, { message: "Enter a phone number or an e-mail address.", path: ["phone"] });

export const noteInput = z.object({ text: z.string().transform((v) => v.trim()).pipe(z.string().min(3, "Write at least 3 characters.").max(4000, "Notes are limited to 4,000 characters.")) });

const minute = z.number().int().min(0).max(1440);
export const workingBlock = z.object({ weekday: z.number().int().min(0).max(6), startMin: minute, endMin: minute })
  .refine((b) => b.endMin > b.startMin, { message: "A working period must end after it starts.", path: ["endMin"] });

export const practitionerInput = z.object({
  id: id.optional(),
  name: personName,
  title: z.string().transform(squash).pipe(z.string().min(2, "Enter a title, e.g. General practitioner.").max(60)),
  hours: z.array(workingBlock).max(28),
  active: z.boolean().default(true),
});

export const serviceInput = z.object({
  id: id.optional(),
  name: z.string().transform(squash).pipe(z.string().min(2, "Enter a service name.").max(60)),
  durationMin: z.number().int().min(5, "At least 5 minutes.").max(480, "At most 8 hours."),
  priceCents: z.number().int().min(0).max(10_000_000),
  practitionerIds: z.array(id).min(1, "Choose at least one practitioner.").max(50),
  active: z.boolean().default(true),
});

export const settingsInput = z.object({
  name: z.string().transform(squash).pipe(z.string().min(2).max(80)),
  slotStepMin: z.number().int().refine((v) => [5, 10, 15, 20, 30, 60].includes(v), "Choose 5, 10, 15, 20, 30 or 60 minutes."),
  minLeadMin: z.number().int().min(0).max(7 * 1440),
  maxDaysAhead: z.number().int().min(1).max(365),
  cancelCutoffMin: z.number().int().min(0).max(7 * 1440),
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. TND."),
  invoicePrefix: z.string().regex(/^[A-Z0-9]{1,8}$/, "Use 1 to 8 capital letters or digits."),
  reminderLeadHours: z.number().int().min(1).max(168),
});

export const password = z.string().min(12, "Use at least 12 characters.").max(200);

export const staffInput = z.object({
  email: email.refine((v) => v !== "", "Enter an e-mail address."),
  name: personName,
  role: z.enum(["admin", "reception", "practitioner"]),
  practitionerId: id.optional(),
  password,
}).refine((s) => s.role !== "practitioner" || !!s.practitionerId, { message: "Link the practitioner profile this login belongs to.", path: ["practitionerId"] });

export const staffUpdate = z.object({
  name: personName,
  role: z.enum(["admin", "reception", "practitioner"]),
  practitionerId: id.optional(),
  active: z.boolean(),
});

export { id as idSchema, isoDate };

/** Parses or throws a DomainError naming the first invalid field. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  const field = issue.path.map(String).join(".") || undefined;
  const message = issue.code === "invalid_type" ? `${field ?? "Value"} is missing or has the wrong type.` : issue.message;
  throw new DomainError("invalid_field", message, field);
}
