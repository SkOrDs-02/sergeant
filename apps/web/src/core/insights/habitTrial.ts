/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Двотижнева перевірка звички: чотирнадцять днів до старту проти чотирнадцяти
 * від старту. Зберігається лише старт, підсумок щоразу рахується із записів.
 */
import { z } from "zod";
import { correlationPlannedR, STORAGE_KEYS } from "@sergeant/shared";
import {
  safeReadLSValidated,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import { loadRoutineState } from "../../modules/routine/lib/routineStorage";
import {
  buildDailySeries,
  DAILY_SERIES_METRICS,
  isClosedDay,
  type DailyMetric,
} from "../lib/chatActions/crossActions/dailySeries";
import {
  isSparse,
  spearman,
} from "../lib/chatActions/crossActions/dailySeriesStats";
import { shiftDayKey } from "./digestCorrelations";

export const TRIAL_DAYS = 14;
/** Днів із записом у кожному періоді, щоб два періоди взагалі порівнювати. */
const MIN_PERIOD_DAYS = 7;
/** На стільки днів звичка мусить статись частіше, інакше перевіряти нічого. */
export const MIN_EXTRA_DAYS = 5;

export const TRIAL_METRICS = [
  "sleep",
  "energy",
  "wellbeing",
  "spending",
  "eating_out_spending",
  "kcal",
  "workouts",
] as const satisfies readonly DailyMetric[];

const TrialSchema = z.object({
  habitId: z.string().min(1),
  habitName: z.string(),
  metric: z.enum(DAILY_SERIES_METRICS),
  startedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((key) => !Number.isNaN(Date.parse(key))),
});
export type HabitTrial = z.infer<typeof TrialSchema>;

export function readTrial(): HabitTrial | null {
  return safeReadLSValidated<HabitTrial | null>(
    STORAGE_KEYS.HABIT_TRIAL,
    TrialSchema.nullable(),
    null,
  );
}

export function saveTrial(trial: HabitTrial | null): void {
  if (trial) safeWriteLS(STORAGE_KEYS.HABIT_TRIAL, trial);
  else safeRemoveLS(STORAGE_KEYS.HABIT_TRIAL);
}

/** Скільки днів звичку виконано в `[from, from + 14)`. */
function doneIn(habitId: string, from: string): number {
  const to = shiftDayKey(from, TRIAL_DAYS);
  const done = loadRoutineState().completions?.[habitId] ?? [];
  return new Set(done.filter((day) => day >= from && day < to)).size;
}

/** Виконання за чотирнадцять днів перед `start`. */
export function doneBefore(habitId: string, start: string): number {
  return doneIn(habitId, shiftDayKey(start, -TRIAL_DAYS));
}

export interface TrialResult {
  /** Номер сьогоднішнього дня перевірки, від 1; більше 14 означає кінець. */
  day: number;
  /** День, коли підсумок готовий. */
  readyOn: string;
  doneBefore: number;
  doneDuring: number;
  before: number[];
  during: number[];
  verdict: "running" | "few" | "notTested" | "none" | "higher" | "lower";
}

export function evaluateTrial(trial: HabitTrial, today: string): TrialResult {
  const { habitId, metric, startedOn } = trial;
  const readyOn = shiftDayKey(startedOn, TRIAL_DAYS);
  const series = buildDailySeries([metric], {
    from: shiftDayKey(startedOn, -TRIAL_DAYS),
    to: shiftDayKey(readyOn, -1),
    today,
  });
  const before: number[] = [];
  const during: number[] = [];
  series.days.forEach((day, i) => {
    const value = series.raw[metric]?.[i];
    if (value === undefined || day > today || !isClosedDay(series, i)) return;
    (day < startedOn ? before : during).push(value);
  });
  const counts = {
    day:
      Math.round((Date.parse(today) - Date.parse(startedOn)) / 86_400_000) + 1,
    readyOn,
    doneBefore: doneBefore(habitId, startedOn),
    doneDuring: doneIn(habitId, startedOn),
    before,
    during,
  };
  return { ...counts, verdict: verdictOf(counts) };
}

function verdictOf(
  c: Omit<TrialResult, "verdict" | "readyOn">,
): TrialResult["verdict"] {
  if (c.day <= TRIAL_DAYS) return "running";
  if (c.doneDuring - c.doneBefore < MIN_EXTRA_DAYS) return "notTested";
  if (Math.min(c.before.length, c.during.length) < MIN_PERIOD_DAYS) {
    return "few";
  }
  const ys = [...c.before, ...c.during];
  if (isSparse(ys)) return "none";
  // Тренд тут не знімається: «до» й «після» самі стоять один за одним, і
  // разом із трендом зникла б і різниця. Тому підсумок каже про інші зміни.
  const r = spearman(
    ys.map((_, i) => (i < c.before.length ? 0 : 1)),
    ys,
  );
  if (Math.abs(r) < correlationPlannedR(ys.length)) return "none";
  return r > 0 ? "higher" : "lower";
}
