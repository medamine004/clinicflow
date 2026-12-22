import { addDays, formatTime, weekdayOf } from "../domain/time.ts";
import type { ISODate } from "../domain/types.ts";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dayLabel(date: ISODate): { weekday: string; day: string; month: string } {
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  return { weekday: DAYS[weekdayOf(date)]!, day: String(d), month: MONTHS[m - 1]! };
}

export function longDate(date: ISODate): string {
  const { weekday, day, month } = dayLabel(date);
  return `${weekday} ${day} ${month} ${date.slice(0, 4)}`;
}

export function nextDays(from: ISODate, count: number): ISODate[] {
  return Array.from({ length: count }, (_, i) => addDays(from, i));
}

export function timeRange(start: number, end: number): string {
  return `${formatTime(start)}–${formatTime(end)}`;
}

export function money(cents: number): string {
  return `${(cents / 100).toFixed(0)} TND`;
}

export { formatTime };

/** Invoice amounts: two decimals and the clinic currency, e.g. "50.00 TND". */
export function amount(cents: number, currency = "TND"): string {
  return `${(cents / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

export function shortDate(date: ISODate): string {
  const { day, month } = dayLabel(date);
  return `${day} ${month}`;
}

export function stamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function age(birthDate: string, today: ISODate): string {
  if (!birthDate) return "";
  const [y, m, d] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  return String(ty - y - (tm < m || (tm === m && td < d) ? 1 : 0));
}

export const STATUS_LABEL: Record<string, string> = {
  booked: "Booked", completed: "Completed", no_show: "No-show", cancelled: "Cancelled",
  issued: "Unpaid", paid: "Paid", void: "Void", queued: "Queued", sent: "Sent", not_sent_no_provider: "Not sent: no provider",
};
