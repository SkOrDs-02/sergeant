/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Текст рядка історії тренувань (F3 аудиту Фізрука): назва й підрядок
 * «тривалість · вправи · підходи · обʼєм». Числа дає доменна
 * `computeWorkoutHistoryStats` (єдине визначення зарахованого підходу),
 * назву — `deriveWorkoutTitle`; тут лише розпізнавання «Швидкого запису» й
 * український формат.
 *
 * AI-CONTEXT: обʼєм «кг×повт» стоїть останнім і однаково приглушеним, як решта
 * підрядка: це контекст, а не похвала (канон §2, «тоннаж — внутрішня цифра»).
 */
import { pluralUa } from "@sergeant/shared";
import {
  computeWorkoutHistoryStats,
  deriveWorkoutTitle,
  type WorkoutHistoryStats,
} from "@sergeant/fizruk-domain/domain";
import type { Workout } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { fmtVolume } from "./numberFmt";
import { formatDistanceHuman } from "./measureFormat";
import { formatPaceMinKm } from "./paceFormat";
import {
  QUICK_LOG_EXERCISE_IDS,
  estimateQuickLogDurationSec,
} from "./quickLogWorkout";
import { formatWorkoutItemsCount } from "./workoutItemsLabel";

const QUICK_IDS: readonly string[] = QUICK_LOG_EXERCISE_IDS;

/**
 * Запис зі «Швидкого запису»: одна вправа з переліку чіпів, один підхід без
 * ваги, тривалість рівно як оцінка `estimateQuickLogDurationSec` (її ніхто не
 * міряє, тож збіг із формулою і є ознакою). Окремого поля в `Workout` немає,
 * а схему не чіпаємо. Історичні записи лічильника мають id `pushups:…`.
 */
export function isQuickLogWorkout(w: Workout): boolean {
  if (typeof w.id === "string" && w.id.startsWith("pushups:")) return true;
  if (!w.endedAt || w.items.length !== 1) return false;
  const item = w.items[0];
  if (!item || !QUICK_IDS.includes(item.exerciseId)) return false;
  const sets = item.sets ?? [];
  const only = sets[0];
  if (sets.length !== 1 || !only || Number(only.weightKg) !== 0) return false;
  const stats = computeWorkoutHistoryStats(w);
  return (
    stats.durationSec === estimateQuickLogDurationSec(Number(only.reps) || 0)
  );
}

export function workoutHistoryTitle(w: Workout): string {
  const copy = messages.fizruk.workoutHistoryRow;
  if (isQuickLogWorkout(w)) return copy.quickLogTitle;
  return deriveWorkoutTitle(w)?.title ?? copy.fallbackTitle;
}

/** «45 хв», «1 год 20 хв», «менше хвилини». */
export function formatHistoryDuration(sec: number): string {
  const copy = messages.fizruk.workoutHistoryRow;
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  if (total < 60) return copy.durationUnderMinute;
  const minutes = Math.round(total / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${minutes} ${copy.durationMin}`;
  return m === 0
    ? `${h} ${copy.durationHour}`
    : `${h} ${copy.durationHour} ${m} ${copy.durationMin}`;
}

function setsLabel(n: number): string {
  const c = messages.fizruk.workoutHistoryRow;
  return `${n} ${pluralUa(n, { one: c.setOne, few: c.setFew, many: c.setMany })}`;
}

/**
 * Частини підрядка без дати (дату додає компонент: вона залежить від
 * «сьогодні»). Для тренувань без повторень (кардіо, «Заняття й час»):
 * тривалість, дистанція, темп замість вправ і підходів.
 */
export function workoutHistoryMetaParts(
  w: Workout,
  stats: WorkoutHistoryStats = computeWorkoutHistoryStats(w),
): string[] {
  const copy = messages.fizruk.workoutHistoryRow;
  const parts: string[] = [];
  if (stats.durationSec !== null)
    parts.push(formatHistoryDuration(stats.durationSec));
  if (stats.timedOnly) {
    if (stats.distanceM > 0) parts.push(formatDistanceHuman(stats.distanceM));
    if (stats.paceMinKm !== null)
      parts.push(`${formatPaceMinKm(stats.paceMinKm)} ${copy.paceUnit}`);
    return parts;
  }
  if (stats.itemCount > 0) {
    parts.push(formatWorkoutItemsCount(stats.doneItemCount, stats.itemCount));
  }
  if (stats.setCount > 0) parts.push(setsLabel(stats.setCount));
  if (stats.tonnageKg > 0) {
    parts.push(
      copy.volumeContext.replace("{value}", fmtVolume(stats.tonnageKg)),
    );
  }
  return parts;
}
