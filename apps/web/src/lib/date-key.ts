const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function toUtcDate(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00Z`);
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;
  const date = toUtcDate(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function addDays(dateKey: string, days: number): string {
  const date = toUtcDate(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function startOfMonth(dateKey: string, months = 0): string {
  const date = toUtcDate(dateKey);
  date.setUTCMonth(date.getUTCMonth() + months, 1);
  return date.toISOString().slice(0, 10);
}

export function weekdayOf(dateKey: string): number {
  return toUtcDate(dateKey).getUTCDay();
}

export function daysEndingOn(lastDay: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(lastDay, index - count + 1));
}

export function formatDay(dateKey: string, today = dateKey): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(dateKey.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(toUtcDate(dateKey));
}

export function formatMonth(dateKey: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(toUtcDate(dateKey));
}

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatDateKeyInTimeZone(timestamp: string, timeZone: string): string {
  let formatter = zonedFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    zonedFormatters.set(timeZone, formatter);
  }
  return formatter.format(new Date(timestamp));
}

export const WEEKDAYS = [
  { name: "Sunday", initial: "S" },
  { name: "Monday", initial: "M" },
  { name: "Tuesday", initial: "T" },
  { name: "Wednesday", initial: "W" },
  { name: "Thursday", initial: "T" },
  { name: "Friday", initial: "F" },
  { name: "Saturday", initial: "S" },
] as const;
