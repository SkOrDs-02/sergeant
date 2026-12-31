/**
 * Last validated: 2026-12-31
 * Status: Active
 *
 * Ціль білка на сьогодні з надбавкою за тренування: одне джерело для Огляду,
 * плану на день, чату й підказок на Головній. Хто показує чи передає денну
 * ціль білка, бере її звідси, а не з `prefs.dailyTargetProtein_g` напряму:
 * інакше екрани називають дві різні цілі в один день.
 */
import {
  addDeviceDays,
  deviceDayKey,
  resolveTrainingDayProtein,
  trainingDayProteinBonusG,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import {
  BUILTIN_PROGRAMS,
  ownProgramRun,
  resolveProgramDay,
  resolveProgramWeek,
} from "@sergeant/fizruk-domain";
import { readBiometrics } from "../../../core/profile/biometrics";
import { getCachedFizrukSqliteState } from "../../fizruk/lib/sqliteReader";
import { collectWeights, latestWeightKg, pointDay } from "./fizrukWeights";

/** Звідки відомо, що день тренувальний. */
export type TrainingDaySource = "done" | "planned";

export interface TodayProteinGoal {
  /** Ефективна ціль білка на сьогодні; `null`, коли базової цілі немає. */
  proteinGoalG: number | null;
  /** Скільки додано до базової цілі, г; 0, коли надбавка не діє. */
  bonusG: number;
  /** Чому надбавка діє; `null`, коли не діє. */
  source: TrainingDaySource | null;
  /** Надбавка, яку варто запропонувати (тумблер вимкнено); 0, коли нема чого. */
  offerG: number;
}

function hasPlannedWorkout(today: string): boolean {
  const { programs, monthlyPlan, workouts } = getCachedFizrukSqliteState();
  if (monthlyPlan?.days?.[today]?.templateId) return true;
  const program = BUILTIN_PROGRAMS.find(
    (p) => p.id === programs?.activeProgramId,
  );
  if (!program) return false;
  const run = ownProgramRun(program, programs?.run);
  if (resolveProgramWeek(program, workouts, run)?.finished) return false;
  return (
    resolveProgramDay(program, workouts, undefined, run?.startedAt).today !==
    null
  );
}

/**
 * Завершене сьогодні тренування або тренування в плані на сьогодні. План
 * пропущено - надбавка лишається до кінця дня: ціль, що падає ввечері, гірша
 * за трохи завищену.
 */
export function readTrainingDaySource(today: string): TrainingDaySource | null {
  const { workouts } = getCachedFizrukSqliteState();
  if (workouts.some((w) => !!w.endedAt && pointDay(w.startedAt) === today)) {
    return "done";
  }
  return hasPlannedWorkout(today) ? "planned" : null;
}

export function readTodayProteinGoal(
  prefs: Pick<NutritionPrefs, "trainingDayProteinEnabled">,
  baseProteinG: number | null | undefined,
  today: string = deviceDayKey(),
  profileWeightKg: number | null | undefined = readBiometrics().weightKg,
): TodayProteinGoal {
  const enabled = prefs.trainingDayProteinEnabled;
  const source = readTrainingDaySource(today);
  const weightKg =
    source === null
      ? null
      : (latestWeightKg(collectWeights(addDeviceDays(today, -13), today)) ??
        profileWeightKg);
  const { proteinG, bonusG } = resolveTrainingDayProtein({
    baseProteinG,
    enabled,
    isTrainingDay: source !== null,
    weightKg,
  });
  return {
    proteinGoalG: proteinG,
    bonusG,
    source: bonusG > 0 ? source : null,
    offerG:
      !enabled && source === "done" && proteinG !== null
        ? trainingDayProteinBonusG(weightKg)
        : 0,
  };
}
