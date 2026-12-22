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
