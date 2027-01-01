/**
 * Last validated: 2026-08-31
 * Status: Active
 *
 * Короткий формат дати для сторінок Фізрука.
 *
 * Тонка обгортка над канонічним `formatDayKeyUk`
 * (`docs/work/specs/audits/unification-modules.md` §2.6): дев'ять копій
 * підпису «день + скорочений місяць» звело до одного форматера. Межу року
 * як і раніше бере годинник ПРИСТРОЮ (ADR-0078): це особистий запис
 * користувача, а не серверний звіт, тож «цей рік» означає рік там, де
 * людина стоїть, а не в Києві.
 */

import { deviceDayKey } from "@sergeant/shared";
import {
  formatDateFull,
  formatDateShort,
  formatDayMonth,
} from "@shared/lib/time/formatDate";

/** Історія показує повний місяць і додає рік лише для дат іншого року. */
export function formatHistoryDate(
  date: Date,
  todayKey: string = deviceDayKey(),
): string {
  if (!Number.isFinite(date.getTime())) return "";
  return deviceDayKey(date).slice(0, 4) === todayKey.slice(0, 4)
    ? formatDayMonth(date)
    : formatDateFull(date);
}

/**
 * Той самий формат, що в доменних підписах «Прогресу» й журналу
 * (іменований `formatDateShort`): «29 лист.», «3 бер.».
 * Власна таблиця місяців (`formatDayKeyUk`: «лис», «бер») давала в одному
 * екрані два написання, тож у Фізруку дати йдуть лише через Intl.
 *
 * Ключ `YYYY-MM-DD` розбирається покомпонентно, без `new Date(key)` (UTC-північ
 * зсуває день).
 *
 * @returns Порожній рядок, якщо ключ не розібрати.
 */
export function formatShortDayKey(
  dayKey: string,
  todayKey: string = deviceDayKey(),
): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!m) return "";
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (!Number.isFinite(date.getTime())) return "";
  const sameYear = dayKey.slice(0, 4) === todayKey.slice(0, 4);
  return formatDateShort(date, { withYear: !sameYear });
}

/**
 * `7 серп.` для дат цього року, `7 серп. 2025 р.` для попередніх.
 *
 * @param value ISO-рядок, timestamp або `Date`.
 * @returns Порожній рядок, якщо дату розібрати не вдалось.
 */
export function formatShortDate(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return formatShortDayKey(deviceDayKey(date));
}
