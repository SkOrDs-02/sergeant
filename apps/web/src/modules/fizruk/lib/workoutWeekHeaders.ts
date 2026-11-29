/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підзаголовки тижнів для історії тренувань (F3). Список приходить від
 * новішого до старішого (`useWorkouts.sorted`), тож підзаголовок стоїть над
 * першим рядком тижня. Межа тижня — понеділок за годинником пристрою
 * (ADR-0078, `deviceMondayStart`), як і в тижневому стріку.
 *
 * «Цей тиждень · N з 2» бере `computeWeeklyStreakBreakdown` (лише повноцінні
 * тренування, канон §8), тож легкий запис число не рухає; «2» це інженерний
 * дефолт `DEFAULT_WEEKLY_STREAK_TARGET`, ратифікувати окремо. Для минулих
 * тижнів числа немає: там лише дата понеділка.
 */
import { deviceDayKey, deviceMondayStart } from "@sergeant/shared";
import {
  computeWeeklyStreakBreakdown,
  type Workout,
} from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";

function weekKeyOf(startedAt: string): string | null {
  const ms = Date.parse(startedAt);
  if (!Number.isFinite(ms)) return null;
  return deviceDayKey(new Date(deviceMondayStart(ms)));
}

/** `workoutId → підзаголовок` лише для першого рядка кожного тижня. */
export function workoutWeekHeaders(
  workouts: readonly Workout[],
  now: Date = new Date(Date.now()),
): Map<string, string> {
  const out = new Map<string, string>();
  const copy = messages.fizruk.workoutHistoryRow;
  const currentKey = deviceDayKey(new Date(deviceMondayStart(now.getTime())));
  const todayKey = deviceDayKey(now);
  const streak = computeWeeklyStreakBreakdown(workouts, { now });
  let prev: string | null = null;
  for (const w of workouts) {
    const key = weekKeyOf(w.startedAt);
    if (key === null || key === prev) continue;
    prev = key;
    out.set(
      w.id,
      key === currentKey
        ? copy.weekCurrent
            .replace("{n}", String(streak.currentWeekWorkouts))
            .replace("{target}", String(streak.targetPerWeek))
        : copy.weekFrom.replace(
            "{date}",
            formatDayKeyUk(key, { todayKey, relative: false }),
          ),
    );
  }
  return out;
}
