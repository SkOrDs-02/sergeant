import type { AnalyticsPeriod } from "@sergeant/finyk-domain/domain/analyticsPeriod";
import {
  formatDateFull,
  formatDateShort,
  formatDayMonth,
  formatMonthYear,
} from "@shared/lib/time/formatDate";

// Ключ дня без зони: форматуємо UTC-полудень у UTC, тоді жоден пояс
// пристрою не зсуне дату на сусідню.
function keyDate(key: string): Date {
  return new Date(`${key}T12:00:00Z`);
}

/** Підпис періоду: «Червень 2026», «2026», «15 черв. – 21 черв. 2026 р.». */
export function formatAnalyticsPeriod(
  p: AnalyticsPeriod,
  todayKey: string,
): string {
  if (p.kind === "month") {
    return formatMonthYear(keyDate(p.fromKey), {
      capitalize: true,
      timeZone: "UTC",
    });
  }
  if (p.kind === "year") return p.fromKey.slice(0, 4);
  const sameYear = p.fromKey.slice(0, 4) === p.toKey.slice(0, 4);
  const from = formatDateShort(keyDate(p.fromKey), {
    timeZone: "UTC",
    withYear: !sameYear,
  });
  const to = formatDateShort(keyDate(p.toKey), {
    timeZone: "UTC",
    withYear: p.toKey.slice(0, 4) !== todayKey.slice(0, 4) || !sameYear,
  });
  return `${from} – ${to}`;
}

/** Назва місяця з малої: «грудень» і в родовому «грудня». */
export function monthNames(dayKey: string): { month: string; monthOf: string } {
  const date = keyDate(dayKey);
  return {
    month: formatMonthYear(date, { timeZone: "UTC" }).split(" ")[0] ?? "",
    monthOf: formatDayMonth(date, { timeZone: "UTC" }).split(" ")[1] ?? "",
  };
}

/** «10 травня 2026 р.» для стану «дані лише з …» (Р5.5). */
export function formatHistoryStart(dayKey: string): string {
  // Нерозривний пробіл: інакше «р.» лишається саме в новому рядку.
  return formatDateFull(keyDate(dayKey), { timeZone: "UTC" }).replace(
    " р.",
    "\u00a0р.",
  );
}
