/**
 * Pure selectors backing the Fizruk **Exercise detail** page (web + mobile).
 *
 * Hoisted from `apps/web/src/modules/fizruk/pages/Exercise.tsx` so both
 * platforms share the same aggregation contract for:
 *   - per-exercise set history (newest-first),
 *   - personal record + "last top" set tracking + PR detection,
 *   - strength weekly trend (Monday-start buckets, capped at 12 weeks),
 *   - cardio (distance) trend buckets (pace / distance),
 *   - load-calculator zones (strength / hypertrophy / endurance).
 *
 * Kept DOM-free: no `window` / `localStorage` consumers here. Date labels
 * are formatted via `Date#toLocaleDateString` in the DEVICE timezone, which
 * is safe in Node and React Native runtimes. Week buckets and their keys
 * come from the device-clock helpers in `@sergeant/shared`
 * (`deviceMondayStart` / `deviceDayKey`): a workout is a personal record, so
 * its day and week follow the device, not Europe/Kyiv
 * ([ADR-0078](../../../../../docs/governance/adr/0078-day-boundary-device-local.md)).
 * The web chart (`apps/web/src/modules/fizruk/lib/exerciseProgress.ts`) uses
 * the same clock, so web and mobile put one workout in one week.
 */

import { deviceDayKey, deviceMondayStart } from "@sergeant/shared";
import { compareIsoDesc } from "../../lib/workoutStats.js";
import { isWorkingSet } from "./setCompletion.js";
import { itemHasVolume } from "./measureItem.js";

import {
  epley1rm,
  progressionTopSet,
  suggestNextSet as suggestNextSetJs,
} from "../../lib/workoutStats.js";
import type {
  SuggestNextSetOptions,
  SuggestedNextSetResult,
} from "../../lib/workoutStats.js";
import type { Workout, WorkoutItem, WorkoutSet } from "./types.js";

/** Typed wrapper around the legacy JS `suggestNextSet` helper. */
export type SuggestedNextSet = SuggestedNextSetResult;

/**
 * Typed re-export of {@link suggestNextSetJs} so TS consumers (mobile,
 * web) get a proper shape without resorting to `any`. Behaviour is
 * identical to the legacy helper; `null` means "not enough data".
 * `options` передаються далі: діапазон повторів і м'який режим — частина
 * того самого контракту підказки.
 */
export function suggestExerciseNextSet(
  lastBestSet: Pick<WorkoutSet, "weightKg" | "reps"> | null | undefined,
  options: SuggestNextSetOptions = {},
): SuggestedNextSet | null {
  return suggestNextSetJs(lastBestSet ?? null, options);
}

const WEEK_BUCKET_CAP = 12;

/**
 * Наскільки поточний рівень має просісти проти піка, щоб це називалось
 * регресом, а не шумом.
 *
 * ⚠️ Інженерний дефолт (канон числа не дає). Epley-1RM чутлива до одного
 * повтору — 100×5 і 100×4 дають 116.7 і 113.3, тобто −3% на тому самому
 * робочому вазі. Без порогу борд писав би «регрес» майже щотижня і
 * перетворився б на шум, який перестають читати.
 */
export const REGRESSION_NOTICE_PCT = 0.05;

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function formatUkDateShort(d: Date): string {
  try {
    // Без `timeZone`: підпис іде в поясі пристрою, бо тиждень і день тренування
    // теж рахуються за годинником пристрою (ADR-0078). Примусовий Europe/Kyiv
    // зсунув би підпис понеділка на день для пристроїв західніше Києва.
    return d.toLocaleDateString("uk-UA", {
      day: "numeric",
      month: "short",
    });
  } catch {
    // Fallback for minimal ICU runtimes — host-local DD.MM (best effort).
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;
  }
}

/** Pair of a parent workout and one of its items matching the target exercise. */
export interface ExerciseHistoryEntry {
  workout: Workout;
  item: WorkoutItem;
}

/** Heaviest 1RM-equivalent set recorded for an exercise, with its timestamp. */
export interface ExerciseBestSet extends WorkoutSet {
  /** ISO timestamp of the parent workout (if known). */
  at?: string | null;
}

/** Aggregated summary for the PR / "next time" cards. */
export interface ExerciseBestSummary {
  /** Max Epley-1RM over the whole history (kg). `0` when no strength sets. */
  best1rm: number;
  /** Best set that produced `best1rm`. `null` when no strength data. */
  bestSet: ExerciseBestSet | null;
  /** Top set of the *most recent* workout — drives the "next time" hint. */
  lastTop: ExerciseBestSet | null;
  /**
   * `true` when the most recent workout's best 1RM strictly exceeds
   * every prior workout's best 1RM. Used to surface the "new PR" banner.
   */
  isNewPR: boolean;
  /**
   * ISO timestamp of the most recent **strength** session for this exercise.
   * `null` when there is no strength data.
   *
   * AI-CONTEXT: це вхід старіння 1RM (канон `fizruk.md` §6) — саме давність
   * останнього підходу, а не давність піка, вирішує, чи безпечно рахувати
   * робочу вагу від рекорду. Див. `oneRmAging.ts`.
   */
  lastStrengthAt: string | null;
  /** Найкраща 1RM у ОСТАННЬОМУ тренуванні (0 — силових сетів там не було). */
  lastWorkoutBest1rm: number;
  /**
   * Поточний рівень просів проти піка більше, ніж на
   * {@link REGRESSION_NOTICE_PCT}.
   *
   * Дзеркало `isNewPR`: борд мав реакцію лише на рух ВГОРУ, тож регрес був
   * невидимий (канон §6 — «PR-борд розуміє регрес»). Це констатація, не осуд:
   * копія на цьому прапорі не має звучати як докір.
   */
  isRegression: boolean;
  /** Відхилення поточного рівня від піка у відсотках (≤ 0 — просів). */
  deltaVsPeakPct: number;
}

/** Bucketed point on a weekly chart. */
export interface ExerciseTrendPoint {
  /** Numeric value for the Y axis (kg for 1RM, kg for volume). */
  value: number;
  /** Short uk-UA date label (e.g. `"15 кві"`) for the X axis. */
  dateLabel: string;
  /** `YYYY-MM-DD` key of the bucket's Monday on the device clock (ADR-0078). */
  weekKey: string;
}

/** Two weekly series for the strength trend card (max 12 weeks each). */
export interface ExerciseStrengthTrend {
  rmPoints: ExerciseTrendPoint[];
  volPoints: ExerciseTrendPoint[];
}

/** Per-session cardio datapoint. */
export interface ExerciseCardioPoint {
  value: number;
  dateLabel: string;
}

/** Pace (min/km) and distance (km) series for the cardio trend cards. */
export interface ExerciseCardioTrend {
  pacePoints: ExerciseCardioPoint[];
  distPoints: ExerciseCardioPoint[];
}

/** A single load-calculator row ("Сила" / "Гіпертрофія" / "Витривалість"). */
export interface LoadCalculatorZone {
  /** Ukrainian label shown in the header row. */
  goal: string;
  /** Identifier for colour-palette lookups in UI layers. */
  tone: "strength" | "hypertrophy" | "endurance";
  /** Description copy ("85–95% від 1RM"). */
  desc: string;
  /** Entries sorted by descending percent. */
  entries: readonly LoadCalculatorEntry[];
}

/** Single percent → kg entry inside a zone. */
export interface LoadCalculatorEntry {
  percent: number;
  /** Weight rounded to the nearest 2.5 kg. `0` when `oneRM <= 0`. */
  kg: number;
}

/** Round a kilogram value to the nearest 2.5 kg bin (non-negative). */
export function roundToNearest2_5(kg: number): number {
  const n = toNum(kg);
  if (n <= 0) return 0;
  return Math.round(n / 2.5) * 2.5;
}

/**
 * Collect all `(workout, item)` pairs whose `item.exerciseId` matches
 * `exerciseId`, sorted by `workout.startedAt` **descending** (newest
 * first). Workouts without a parseable `startedAt` sink to the bottom
 * so a single malformed row never hides valid data.
 */
export function collectExerciseHistory(
  workouts: readonly Workout[] | null | undefined,
  exerciseId: string,
): ExerciseHistoryEntry[] {
  if (!exerciseId) return [];
  const out: ExerciseHistoryEntry[] = [];
  for (const w of workouts ?? []) {
    for (const it of w?.items ?? []) {
      if (!it || it.exerciseId !== exerciseId) continue;
      out.push({ workout: w, item: it });
    }
  }
  out.sort((a, b) =>
    compareIsoDesc(a.workout?.startedAt, b.workout?.startedAt),
  );
  return out;
}

/**
 * Compute the personal-record / "last top set" / new-PR summary off a
 * history list produced by {@link collectExerciseHistory}. The function
 * is a pure fold — it does not look at the broader workouts list, so
 * callers control the scope (e.g. filtering to a date range).
 */
export function computeExerciseBest(
  history: readonly ExerciseHistoryEntry[],
): ExerciseBestSummary {
  let best1rm = 0;
  let bestSet: ExerciseBestSet | null = null;
  const latestSets: WorkoutSet[] = [];
  let latestAt: string | null = null;
  let lastWorkoutBest1rm = 0;
  let priorBest1rm = 0;
  let lastStrengthAt: string | null = null;

  // Під strict-index `history[0]` має тип `T | undefined`, тому
  // явно проводимо через optional-chain — зберігаємо стару семантику
  // «`null` коли історія порожня».
  const lastWorkoutId =
    history.length > 0 ? (history[0]?.workout?.id ?? null) : null;

  for (const { workout, item } of history) {
    if (item?.type !== "strength") continue;
    const isLatest = workout?.id === lastWorkoutId;
    const sets = Array.isArray(item.sets) ? item.sets : [];
    const volumeItem = itemHasVolume(item);
    // Історія відсортована новішим-першим, тож перша силова позиція і є
    // остання сесія. Порівнюємо рядки, а не беремо `history[0]`: останнє
    // тренування могло бути кардіо, і тоді 1RM старіє від силового, а не
    // від будь-якого запису.
    const startedAt = workout?.startedAt;
    if (typeof startedAt === "string" && startedAt.length > 0) {
      if (lastStrengthAt === null || startedAt > lastStrengthAt) {
        lastStrengthAt = startedAt;
      }
    }
    for (const s of sets) {
      // Розминка й незроблене — не рекорд і не верхній підхід (П-Фз3-1).
      if (!isWorkingSet(s)) continue;
      // «Лише повтори»: вага — залишок, e1RM від неї не рахуємо (як тоннаж).
      const est = volumeItem ? epley1rm(s.weightKg, s.reps) : 0;
      if (est > best1rm) {
        best1rm = est;
        bestSet = {
          weightKg: toNum(s.weightKg),
          reps: toNum(s.reps),
          at: workout?.startedAt ?? null,
        };
      }
      if (isLatest) {
        if (est > lastWorkoutBest1rm) lastWorkoutBest1rm = est;
        // «Лише повтори»: залишкова вага не робить верхнього підходу, від
        // якого підказка рахувала б наступний (`lastTop` = null).
        if (volumeItem) latestSets.push(s);
        latestAt = workout?.startedAt ?? null;
      } else if (est > priorBest1rm) {
        priorBest1rm = est;
      }
    }
  }

  const lastTopRaw = progressionTopSet(latestSets);
  const lastTopSet: ExerciseBestSet | null = lastTopRaw
    ? {
        weightKg: toNum(lastTopRaw.weightKg),
        reps: toNum(lastTopRaw.reps),
        at: latestAt,
      }
    : null;

  // Перше тренування вправи рекордом не є: порівнювати ще нема з чим.
  const isNewPR = priorBest1rm > 0 && lastWorkoutBest1rm > priorBest1rm;
  const deltaVsPeakPct =
    best1rm > 0 && lastWorkoutBest1rm > 0
      ? Math.round(((lastWorkoutBest1rm - best1rm) / best1rm) * 100)
      : 0;
  const isRegression =
    lastWorkoutBest1rm > 0 &&
    best1rm > 0 &&
    lastWorkoutBest1rm < best1rm * (1 - REGRESSION_NOTICE_PCT);

  return {
    best1rm,
    bestSet,
    lastTop: lastTopSet,
    isNewPR,
    lastStrengthAt,
    lastWorkoutBest1rm,
    isRegression,
    deltaVsPeakPct,
  };
}

/**
 * Group the strength history into Monday-starting weekly buckets (DEVICE
 * clock, ADR-0078) and return up to the **last 12** buckets per series:
 *  - `rmPoints.value` = round(max Epley-1RM in the week, kg);
 *  - `volPoints.value` = round(sum of `weightKg × reps`, kg).
 * Non-strength items and items without a parseable `startedAt` are skipped.
 * A week whose value is 0 (no completed set yet, or only reps above the Epley
 * cap) gives no point, so the two series may differ in length.
 */
export function computeExerciseWeeklyTrend(
  history: readonly ExerciseHistoryEntry[],
): ExerciseStrengthTrend {
  const byWeek = new Map<
    string,
    { maxRm: number; vol: number; weekStartMs: number }
  >();

  for (const { workout, item } of history) {
    if (item?.type !== "strength") continue;
    const iso = workout?.startedAt;
    if (!iso) continue;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) continue;
    const weekStart = deviceMondayStart(t);
    const key = deviceDayKey(weekStart);
    const sets = Array.isArray(item.sets) ? item.sets : [];
    const volumeItem = itemHasVolume(item);
    let maxRm = 0;
    let vol = 0;
    for (const s of sets) {
      if (!isWorkingSet(s)) continue;
      if (!volumeItem) continue;
      const rm = epley1rm(s.weightKg, s.reps);
      if (rm > maxRm) maxRm = rm;
      vol += toNum(s.weightKg) * toNum(s.reps);
    }
    const prev = byWeek.get(key) ?? {
      maxRm: 0,
      vol: 0,
      weekStartMs: weekStart,
    };
    byWeek.set(key, {
      maxRm: Math.max(prev.maxRm, maxRm),
      vol: prev.vol + vol,
      weekStartMs: weekStart,
    });
  }

  const weeks = [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b));
  const toPoints = (
    pick: (week: { maxRm: number; vol: number }) => number,
  ): ExerciseTrendPoint[] =>
    weeks
      .filter(([, v]) => pick(v) > 0)
      .slice(-WEEK_BUCKET_CAP)
      .map(([key, v]) => ({
        value: Math.round(pick(v)),
        dateLabel: formatUkDateShort(new Date(v.weekStartMs)),
        weekKey: key,
      }));

  return {
    rmPoints: toPoints((v) => v.maxRm),
    volPoints: toPoints((v) => v.vol),
  };
}

/**
 * Build the cardio trend — one point per distance-type session (oldest
 * first), capped at the last 12 sessions. Pace is min/km, distance km.
 * Sessions with no positive distance+duration pair are skipped.
 */
export function computeExerciseCardioTrend(
  history: readonly ExerciseHistoryEntry[],
): ExerciseCardioTrend {
  const pace: ExerciseCardioPoint[] = [];
  const dist: ExerciseCardioPoint[] = [];
  // History is newest-first; iterate in reverse to emit oldest-first.
  for (let i = history.length - 1; i >= 0; i -= 1) {
    // Під strict-index `history[i]` дає `T | undefined`; інваріант
    // циклу `0 ≤ i < history.length` гарантує визначеність, але
    // перевіряємо явно замість non-null assertion.
    const entry = history[i];
    if (!entry) continue;
    const { workout, item } = entry;
    if (item?.type !== "distance") continue;
    const iso = workout?.startedAt;
    if (!iso) continue;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) continue;
    const distM = toNum(item.distanceM);
    const durSec = toNum(item.durationSec);
    if (distM <= 0 || durSec <= 0) continue;
    const distKm = distM / 1000;
    const paceMinKm = durSec / 60 / distKm;
    const dateLabel = formatUkDateShort(new Date(t));
    pace.push({ value: Math.round(paceMinKm * 10) / 10, dateLabel });
    dist.push({ value: Math.round(distKm * 100) / 100, dateLabel });
  }
  return {
    pacePoints: pace.slice(-WEEK_BUCKET_CAP),
    distPoints: dist.slice(-WEEK_BUCKET_CAP),
  };
}

/** Canonical percent ladder used by the load-calculator card. */
const LOAD_CALCULATOR_ZONES: ReadonlyArray<{
  goal: string;
  tone: LoadCalculatorZone["tone"];
  desc: string;
  percents: readonly number[];
}> = [
  {
    goal: "Сила",
    tone: "strength",
    desc: "85–95% від 1RM",
    percents: [95, 90, 85],
  },
  {
    goal: "Гіпертрофія",
    tone: "hypertrophy",
    desc: "65–80% від 1RM",
    percents: [80, 75, 70, 65],
  },
  {
    goal: "Витривалість",
    tone: "endurance",
    desc: "50–65% від 1RM",
    percents: [65, 60, 55, 50],
  },
];

/**
 * Build the load-calculator rows for a given 1RM. Returns an empty
 * array when `oneRM <= 0` so UI callers can short-circuit the card.
 */
export function buildLoadCalculatorZones(oneRM: number): LoadCalculatorZone[] {
  const base = toNum(oneRM);
  if (base <= 0) return [];
  return LOAD_CALCULATOR_ZONES.map((z) => ({
    goal: z.goal,
    tone: z.tone,
    desc: z.desc,
    entries: z.percents.map((percent) => ({
      percent,
      kg: roundToNearest2_5(base * (percent / 100)),
    })),
  }));
}
