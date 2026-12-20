// Status: Active
import { deviceDayKey } from "@sergeant/shared";
export function evidenceDay(search: string) {
  const d = new URLSearchParams(search).get("date");
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return undefined;
  const instant = new Date(d + "T12:00:00");
  return Number.isFinite(instant.getTime()) && deviceDayKey(instant) === d
    ? d
    : undefined;
}
export function entriesForDay<T>(
  items: readonly T[],
  day: string,
  stamp: (entry: T) => string,
) {
  return items.filter((e) => deviceDayKey(new Date(stamp(e))) === day);
}
