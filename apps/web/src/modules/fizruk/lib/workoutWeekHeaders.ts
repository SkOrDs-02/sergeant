/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підзаголовки тижнів для історії тренувань (F3). Список приходить від
 * новішого до старішого (`useWorkouts.sorted`), тож підзаголовок стоїть над
 * першим рядком тижня. Межа тижня — понеділок за годинником пристрою
 * (ADR-0078, `deviceMondayStart`), як і в тижневому стріку.
 *
 * Тиждень визначає `endedAt ?? startedAt` (як серія). Список упорядкований за
 * `startedAt`, а ключ за завершенням: рядок, що перетнув північ понеділка,
 * може опинитись «не на своєму місці» лише на межі, і підзаголовок тоді
 * ставиться при першій зміні ключа.
 *
 * «Цей тиждень · N з 2» бере `computeWeeklyStreakBreakdown` (лише повноцінні
 * тренування, канон §8), тож легкий запис число не рухає; «2» це інженерний
 * дефолт `DEFAULT_WEEKLY_STREAK_TARGET`, ратифікувати окремо. Для минулих
 * тижнів числа немає: там лише дата понеділка.
 */
import { deviceDayKey, deviceMondayStart, pluralUa } from "@sergeant/shared";
import {
  computeWeeklyStreakBreakdown,
  type Workout,
} from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { formatHistoryDate } from "./dateFmt";

// Тиждень за ЗАВЕРШЕННЯМ, як у серії (`computeWeeklyStreakBreakdown` читає
// `endedAt`): тренування нд 23:30 → пн 00:30 стоїть у понеділковому тижні, а не
// під минулим. Незавершене (активне) ще не має `endedAt`, тож бере початок.
function weekKeyOf(w: Pick<Workout, "startedAt" | "endedAt">): number | null {
  const ms = deviceMondayStart(w.endedAt ?? w.startedAt);
  return Number.isFinite(ms) ? ms : null;
}

function currentWeekLabel(
  n: number,
  target: number,
  hasShortEntries: boolean,
): string {
  const copy = messages.fizruk.workoutHistoryRow;
  if (hasShortEntries) {
    return (n > target ? copy.weekStreakMet : copy.weekStreak)
      .replace("{n}", String(n))
      .replace("{target}", String(target));
  }
  if (n > target) {
    const unit = pluralUa(n, {
      one: "тренування",
      few: "тренування",
      many: "тренувань",
    });
    return copy.weekAboveTarget.replace("{count}", String(n) + " " + unit);
  }
  return copy.weekCurrent
    .replace("{n}", String(n))
    .replace("{target}", String(target));
}

/** `workoutId → підзаголовок` лише для першого рядка кожного тижня. */
export function workoutWeekHeaders(
  workouts: readonly Workout[],
  now: Date = new Date(Date.now()),
): Map<string, string> {
  const out = new Map<string, string>();
  const copy = messages.fizruk.workoutHistoryRow;
  const currentKey = deviceMondayStart(now);
  const todayKey = deviceDayKey(now);
  const streak = computeWeeklyStreakBreakdown(workouts, { now });
  const completedThisWeek = workouts.filter(
    (w) => w.endedAt && weekKeyOf(w) === currentKey,
  ).length;
  let prev: number | null = null;
  for (const w of workouts) {
    const key = weekKeyOf(w);
    if (key === null || key === prev) continue;
    prev = key;
    out.set(
      w.id,
      key === currentKey
        ? currentWeekLabel(
            streak.currentWeekWorkouts,
            streak.targetPerWeek,
            completedThisWeek > streak.currentWeekWorkouts,
          )
        : copy.weekFrom.replace(
            "{date}",
            formatHistoryDate(new Date(key), todayKey),
          ),
    );
  }
  return out;
}
