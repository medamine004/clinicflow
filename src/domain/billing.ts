import { DomainError } from "./types.ts";
import type { Appointment, Invoice, InvoiceLine, InvoiceStatus, Service } from "./types.ts";

/** Sequential, gap-free numbers per year: CF-2027-0001. */
export function nextInvoiceNumber(prefix: string, year: number, existing: Iterable<Pick<Invoice, "number">>): string {
  const head = `${prefix}-${year}-`;
  let max = 0;
  for (const inv of existing) {
    if (inv.number.startsWith(head)) max = Math.max(max, Number(inv.number.slice(head.length)) || 0);
  }
  return head + String(max + 1).padStart(4, "0");
}

export function linesFor(appt: Appointment, service: Service): InvoiceLine[] {
  return [{ description: `${service.name} (${appt.date})`, amountCents: service.priceCents }];
}

export function total(lines: InvoiceLine[]): number {
  return lines.reduce((s, l) => s + l.amountCents, 0);
}

/** Only completed visits are billed, and only once (a voided invoice can be replaced). */
export function assertBillable(appt: Appointment, invoices: Invoice[]): void {
  if (appt.status !== "completed") throw new DomainError("not_billable", "Only completed visits can be invoiced.");
  if (invoices.some((i) => i.appointmentId === appt.id && i.status !== "void")) {
    throw new DomainError("already_invoiced", "This visit already has an invoice.");
  }
}

const TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = { issued: ["paid", "void"], paid: [], void: [] };

export function assertInvoiceTransition(from: InvoiceStatus, to: InvoiceStatus): void {
  if (!TRANSITIONS[from].includes(to)) throw new DomainError("invalid_transition", `An invoice that is ${from} cannot become ${to}.`);
}
