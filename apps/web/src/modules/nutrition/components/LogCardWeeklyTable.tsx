/**
 * Last validated: 2026-05-14
 * Status: Active
 */
/* eslint-disable sergeant-design/no-cyrillic-jsx-literal -- pre-existing i18n tech debt; strings moved from LogCard.tsx during T3 decomposition */
import { formatUaShortWeekdayDate } from "@shared/lib/time/uaWeekdayDate";
import { useMemo } from "react";
import { messages } from "@shared/i18n/uk";
import { addDaysISODate, getMacrosForDateRange } from "../lib/nutritionStorage";
import {
  deviceDayKey,
  deviceWeekStartKey,
  type NutritionLog,
} from "@sergeant/nutrition-domain";

/** «Пн, 17 лист.»: день тижня й дата людською мовою, а не `11-17`. */
function formatDayLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  return formatUaShortWeekdayDate(date);
}

interface LogCardWeeklyTableProps {
  log: NutritionLog;
  selectedDate: string;
  /** Тап по даті відкриває цей день у журналі. */
  onPickDay: (date: string) => void;
}

export function LogCardWeeklyTable({
  log,
  selectedDate,
  onPickDay,
}: LogCardWeeklyTableProps) {
  // Календарний тиждень Пн-Нд обраного дня, а не ковзні 7 днів до нього:
  // так само рахують огляд Їжі і звіти хаба (канон: тиждень з понеділка,
  // ISO 8601; FULL-20261126-UX-1). `getMacrosForDateRange` ставить найстарший
  // першим, тож кінець у неділю дає Пн…Нд.
  const weekRows = useMemo(() => {
    const [y, m, d] = selectedDate.split("-").map(Number);
    const anchor = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
    const weekEnd = addDaysISODate(deviceWeekStartKey(anchor), 6);
    return getMacrosForDateRange(log, weekEnd, 7);
  }, [log, selectedDate]);

  const todayKey = deviceDayKey(new Date());

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-style-label text-left tabular-nums">
        <thead>
          <tr className="text-style-caption font-semibold text-subtle">
            <th className="py-1 pr-2">Дата</th>
            <th className="py-1 pr-2">Ккал</th>
            <th className="py-1 pr-2">Б</th>
            <th className="py-1 pr-2">Ж</th>
            <th className="py-1">В</th>
          </tr>
        </thead>
        <tbody>
          {weekRows.map((r) => (
            <tr key={r.date} className="border-t border-line text-text">
              <td className="pr-2">
                <button
                  type="button"
                  onClick={() => onPickDay(r.date)}
                  className="focus-ring min-h-[44px] w-full rounded-lg text-left"
                >
                  {formatDayLabel(r.date)}
                </button>
              </td>
              {!log[r.date]?.meals.length ? (
                // Порожній день це неповні дані, а не нульове
                // споживання (канон §5.2).
                <td colSpan={4} className="py-1 text-subtle">
                  {/* День ще не настав: записів там і не мало бути. */}
                  {r.date <= todayKey && messages.nutrition.weekKcal.emptyDay}
                </td>
              ) : (
                <>
                  <td className="py-1 pr-2">
                    {log[r.date]?.meals.some((m) => m.macros?.kcal != null)
                      ? Math.round(r.kcal)
                      : "—"}
                  </td>
                  <td className="py-1 pr-2">
                    {log[r.date]?.meals.some((m) => m.macros?.protein_g != null)
                      ? Math.round(r.protein_g)
                      : "—"}
                  </td>
                  <td className="py-1 pr-2">
                    {log[r.date]?.meals.some((m) => m.macros?.fat_g != null)
                      ? Math.round(r.fat_g)
                      : "—"}
                  </td>
                  <td className="py-1">
                    {log[r.date]?.meals.some((m) => m.macros?.carbs_g != null)
                      ? Math.round(r.carbs_g)
                      : "—"}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
