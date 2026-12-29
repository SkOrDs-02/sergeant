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
  isWorkingSet,
  type WorkoutHistoryStats,
} from "@sergeant/fizruk-domain/domain";
import type { Workout } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { fmtVolume } from "./numberFmt";
import { formatDistanceHuman } from "./measureFormat";
import { formatPaceMinKm } from "./paceFormat";
import { QUICK_LOG_EXERCISE_IDS } from "./quickLogWorkout";
import { formatWorkoutItemsCount } from "./workoutItemsLabel";

const QUICK_IDS: readonly string[] = QUICK_LOG_EXERCISE_IDS;

/**
 * Запис зі «Швидкого запису»: одна вправа з переліку чіпів, а id вправи
 * `${id тренування}_i1`, який пише `buildQuickLogWorkout` (решта шляхів дають
 * `i_<uuid>`). Це стабільний маркер: збіг тривалості з оцінкою ловив і звичайне
 * 30-секундне тренування. Історичні записи лічильника мають id `pushups:…`.
 * Окремого поля в `Workout` немає, а схему не чіпаємо.
 */
export function isQuickLogWorkout(w: Workout): boolean {
  if (typeof w.id === "string" && w.id.startsWith("pushups:")) return true;
  if (!w.endedAt || w.items.length !== 1) return false;
  const item = w.items[0];
  if (!item || !QUICK_IDS.includes(item.exerciseId)) return false;
  return item.id === `${w.id}_i1`;
}

export function workoutHistoryTitle(w: Workout): string {
  const copy = messages.fizruk.workoutHistoryRow;
  if (isQuickLogWorkout(w)) return copy.quickLogTitle;
  return deriveWorkoutTitle(w)?.title ?? copy.fallbackTitle;
}

/** Коротка назва рядка: «Жим штанги та ще 3» замість «Жим штанги, Тяга +2». */
export function workoutRowTitle(w: Workout): string {
  const title = workoutHistoryTitle(w);
  if (deriveWorkoutTitle(w)?.source !== "exercises") return title;
  const completed = w.items.filter((item) =>
    item.sets?.some((set) => isWorkingSet(set, item)),
  );
  const named = (completed.length ? completed : w.items)
    .map((item) => item.nameUk?.trim())
    .filter(Boolean);
  const first = named[0];
  // Одна повторена назва нічого не додає, як і в `deriveWorkoutTitle`.
  return first && new Set(named).size > 1 && title.startsWith(first)
    ? `${first} ${fizrukPagesMessages.workouts.more} ${named.length - 1}`
    : title;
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

/** Роздільник «·» липне до наступної частини, тож не висить у кінці рядка. */
export function joinMetaParts(parts: readonly string[]): string {
  return parts.join(" ·\u00A0");
}

export interface WorkoutHistoryMetaLines {
  /** Після дати: тривалість. */
  readonly primary: string[];
  /** Другий рядок: вправи · підходи · обʼєм або дистанція · темп. */
  readonly secondary: string[];
}

/**
 * Два логічні рядки підрядка без дати (дату додає компонент). Для тренувань
 * без повторень (кардіо, «Заняття й час»): тривалість, потім дистанція й темп
 * замість вправ і підходів.
 */
export function workoutHistoryMetaLines(
  w: Workout,
  stats: WorkoutHistoryStats = computeWorkoutHistoryStats(w),
): WorkoutHistoryMetaLines {
  const copy = messages.fizruk.workoutHistoryRow;
  const primary: string[] = [];
  const secondary: string[] = [];
  if (stats.durationSec !== null)
    primary.push(formatHistoryDuration(stats.durationSec));
  if (stats.timedOnly) {
    if (stats.distanceM > 0)
      secondary.push(formatDistanceHuman(stats.distanceM));
    if (stats.paceMinKm !== null)
      secondary.push(`${formatPaceMinKm(stats.paceMinKm)} ${copy.paceUnit}`);
    return { primary, secondary };
  }
  if (stats.itemCount > 0) {
    secondary.push(
      formatWorkoutItemsCount(stats.doneItemCount, stats.itemCount),
    );
  }
  if (stats.setCount > 0) secondary.push(setsLabel(stats.setCount));
  if (stats.tonnageKg > 0) {
    secondary.push(
      copy.volumeContext.replace("{value}", fmtVolume(stats.tonnageKg)),
    );
  }
  return { primary, secondary };
}
