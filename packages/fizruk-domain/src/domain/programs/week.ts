/**
 * Тижні програми (спека `docs/work/specs/fizruk-warmup-notes-program-weeks.md`,
 * § 3, рішення власника 2026-12-30).
 *
 * Програму рухають повноцінні тренування, а не календар (П-10), тому тиждень
 * = повне коло `schedule`: пауза номер не змінює.
 */

import { isFullWorkout } from "../workouts/activityWeight.js";
import type { Workout } from "../types.js";
import { isWorkingSet } from "../workouts/setCompletion.js";
import type { ProgramCursorWorkout } from "./cursor.js";
import type { TrainingProgramDef } from "./types.js";

/**
 * Відлік для програми, яку активували ДО появи тижнів і яка не має
 * `startedAt`: старі тренування не рахуємо, інакше людина з довгою історією
 * одразу побачила б «Програму пройдено».
 */
export const PROGRAM_WEEKS_EPOCH = "2026-12-30T00:00:00.000Z";

/** Звичайних тижнів між пропозиціями легшого. */
const LIGHTER_WEEK_EVERY = 4;

export interface ProgramProgress {
  /** Повноцінних тренувань програми від початку проходження. */
  readonly done: number;
  /** Скільки їх у всій програмі. */
  readonly total: number;
  /** Поточний тиждень, 1..`weeks`; у пройденій програмі останній. */
  readonly week: number;
  readonly weeks: number;
  readonly finished: boolean;
}

/** Тренування цього проходження програми, від старішого до новішого. */
export function programRunWorkouts<W extends ProgramCursorWorkout>(
  program: TrainingProgramDef,
  workouts: readonly W[],
  startedAt: string | null | undefined,
): W[] {
  const parsed = Date.parse(startedAt ?? "");
  const from = Number.isFinite(parsed)
    ? parsed
    : Date.parse(PROGRAM_WEEKS_EPOCH);
  const at = (w: W) => Date.parse(w.startedAt ?? "");
  return workouts
    .filter((w) => {
      const ref = w?.programRef;
      return (
        ref?.programId === program.id &&
        program.schedule[ref.slot] !== undefined &&
        at(w) >= from &&
        isFullWorkout(w)
      );
    })
    .sort((a, b) => at(a) - at(b));
}

export function resolveProgramProgress(
  program: TrainingProgramDef,
  workouts: readonly ProgramCursorWorkout[],
  startedAt: string | null | undefined,
): ProgramProgress | null {
  const perWeek = program.schedule.length;
  const weeks = program.durationWeeks;
  if (perWeek === 0 || weeks <= 0) return null;
  const done = programRunWorkouts(program, workouts, startedAt).length;
  const total = perWeek * weeks;
  return {
    done,
    total,
    week: Math.min(Math.floor(done / perWeek) + 1, weeks),
    weeks,
    finished: done >= total,
  };
}

/**
 * Чи пропонувати легший тиждень: після кожних чотирьох, крім останнього
 * тижня програми. 6 і 8 тижнів → 5; 12 тижнів → 5 і 9.
 */
export function isLighterWeekOffered(
  program: Pick<TrainingProgramDef, "durationWeeks">,
  week: number,
): boolean {
  return (
    week > 1 &&
    week < program.durationWeeks &&
    (week - 1) % LIGHTER_WEEK_EVERY === 0
  );
}

/** Підходів у легший тиждень: половина плану, 3 → 2, 5 → 3. */
export function lighterWeekSets(sets: number): number {
  return Math.ceil(sets / 2);
}

/**
 * Одне проходження програми: звідки рахувати тижні і що людина відповіла про
 * легші. `programId` усередині, бо старий клієнт міняє активну програму, не
 * чіпаючи цього запису: чуже проходження не читаємо.
 */
export interface ProgramRun {
  readonly programId: string;
  readonly startedAt: string;
  /** Номер тижня → «легший» чи «звичайний». Без ключа ще не питали. */
  readonly lighterWeeks: Readonly<Record<string, boolean>>;
}

export function startProgramRun(
  programId: string,
  now: Date = new Date(),
): ProgramRun {
  return { programId, startedAt: now.toISOString(), lighterWeeks: {} };
}

/** Рядок із бази, бекапу чи синку → проходження; зіпсоване = `null`. */
export function parseProgramRun(raw: unknown): ProgramRun | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof value !== "object" || value === null) return null;
  const { programId, startedAt, lighterWeeks } = value as Record<
    string,
    unknown
  >;
  if (typeof programId !== "string" || programId === "") return null;
  if (
    typeof startedAt !== "string" ||
    !Number.isFinite(Date.parse(startedAt))
  ) {
    return null;
  }
  const weeks: Record<string, boolean> = {};
  if (typeof lighterWeeks === "object" && lighterWeeks !== null) {
    for (const [week, lighter] of Object.entries(lighterWeeks)) {
      if (/^\d{1,3}$/.test(week) && typeof lighter === "boolean") {
        weeks[week] = lighter;
      }
    }
  }
  return { programId, startedAt, lighterWeeks: weeks };
}

/** Проходження саме цієї програми, чуже не рахується. */
export function ownProgramRun(
  program: TrainingProgramDef,
  run: ProgramRun | null | undefined,
): ProgramRun | null {
  return run?.programId === program.id ? run : null;
}

export interface ProgramWeekState extends ProgramProgress {
  /** Тиждень людина обрала легшим. */
  readonly lighter: boolean;
  /** Легший тиждень можна запропонувати, відповіді ще немає. */
  readonly offerLighter: boolean;
}

export function resolveProgramWeek(
  program: TrainingProgramDef,
  workouts: readonly ProgramCursorWorkout[],
  run: ProgramRun | null | undefined,
): ProgramWeekState | null {
  const own = ownProgramRun(program, run);
  const progress = resolveProgramProgress(program, workouts, own?.startedAt);
  if (!progress) return null;
  const offered =
    !progress.finished && isLighterWeekOffered(program, progress.week);
  const answer = own?.lighterWeeks[String(progress.week)];
  return {
    ...progress,
    lighter: offered && answer === true,
    offerLighter: offered && answer === undefined,
  };
}

export interface ProgramWeightChange {
  readonly exerciseId: string;
  readonly name: string;
  readonly fromKg: number;
  readonly toKg: number;
}

/**
 * Вага перших силових вправ програми на початку й наприкінці: найважчий
 * робочий підхід першого й останнього тренування з вправою.
 */
export function programWeightChanges(
  program: TrainingProgramDef,
  workouts: readonly Workout[],
  startedAt: string | null | undefined,
  limit = 2,
): ProgramWeightChange[] {
  const run = programRunWorkouts(program, workouts, startedAt);
  const ids = new Set(
    program.schedule.flatMap(
      (s) => program.sessions[s.sessionKey]?.exerciseIds ?? [],
    ),
  );
  const out: ProgramWeightChange[] = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const tops: { name: string; kg: number }[] = [];
    for (const w of run) {
      const item = (w.items ?? []).find((it) => it.exerciseId === id);
      if (!item) continue;
      const kg = Math.max(
        0,
        ...(item.sets ?? [])
          .filter((set) => isWorkingSet(set, item))
          .map((set) => set.weightKg ?? 0),
      );
      if (kg > 0) tops.push({ name: item.nameUk, kg });
    }
    const first = tops[0];
    const last = tops[tops.length - 1];
    if (first && last && tops.length > 1) {
      out.push({
        exerciseId: id,
        name: last.name,
        fromKg: first.kg,
        toKg: last.kg,
      });
    }
  }
  return out;
}
