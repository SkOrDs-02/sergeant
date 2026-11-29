/**
 * Last validated: 2026-10-23
 * Status: Active
 */
import {
  computeNextSetAging,
  programPlanTargetReps,
  progressionTopSet,
  suggestNextSet,
  epley1rmClamped,
} from "@sergeant/fizruk-domain";
import type {
  ReadinessAnswer,
  SuggestedNextSetResult,
  WorkoutProgramRef,
  WorkoutVariantChoice,
} from "@sergeant/fizruk-domain";
import { findExerciseById } from "@sergeant/fizruk-domain/data";
import { messages } from "@shared/i18n/uk";
import { fmt } from "../../lib/numberFmt";
import { filterNonEmptyStrengthSets } from "./WorkoutItemLastTimeHint";
import type { LastByExerciseEntry } from "./WorkoutItemLastTimeHint";

export interface WorkoutItemNextSetHintProps {
  /** Останнє тренування з цією вправою (`lastByExerciseId`). */
  last: LastByExerciseEntry | undefined;
  exerciseId: string | null | undefined;
  isReadOnly: boolean;
  /**
   * Відповідь про готовність із ПОТОЧНОГО тренування (`Workout.wellbeing`).
   * Немає або нейтральна — картка виглядає рівно як до цієї фічі.
   */
  readiness?: ReadinessAnswer | null | undefined;
  /** Привʼязка тренування до сесії програми (П-10) — звідти план повторів. */
  programRef?: WorkoutProgramRef | null | undefined;
  onApply: (
    weightKg: number,
    reps: number,
    variant: WorkoutVariantChoice,
  ) => void;
}

/**
 * Причини МʼЯКОГО РЕЖИМУ, і лише вони. Готовність сюди навмисно не додана:
 * `returnReason` віддає `computeNextSetAging` з історії вправи (затухання 1ПМ,
 * вікно після травми), а готовність — це самозвіт про сьогодні. Змішати їх в
 * одному переліку означало б, що `ReturnProtocolNotice` (компонент про
 * старіння 1ПМ) мусив би знати про сон, а `aging.returnReason` міг би
 * набути значення, якого `computeNextSetAging` не вміє видавати.
 */
const RETURN_REASON_TEXT: Record<string, string> = {
  layoff: messages.fizruk.nextSetHint.softLayoff,
  injury: messages.fizruk.nextSetHint.softInjury,
};

/**
 * Підказка наступного підходу (з режимом повернення й готовністю) — одне
 * обчислення на картку-підказку і на базу кроків `SetSteppers`, щоб «+2,5»
 * не рахувався від сирого «було» там, де підказка вже знижена.
 */
export function computeNextSetSuggestion({
  last,
  exerciseId,
  readiness,
  programRef,
}: {
  last: LastByExerciseEntry | undefined;
  exerciseId: string | null | undefined;
  readiness?: ReadinessAnswer | null | undefined;
  programRef?: WorkoutProgramRef | null | undefined;
}): SuggestedNextSetResult | null {
  if (last?.type !== "strength") return null;

  const best = progressionTopSet(filterNonEmptyStrengthSets(last.sets));
  if (!best) return null;

  // Режим повернення дивиться на ВСЮ історію вправи, а не лише на останню
  // сесію (аудит `logic-04`): одне легке заняття після паузи його не знімає,
  // як і на сторінці вправи.
  const aging = computeNextSetAging({
    lastBest1rm: epley1rmClamped(best),
    lastSessionAt: last._startedAt ?? null,
    sessions: last._sessions,
    injuryClearedAt: last._injuryClearedAt ?? null,
  });
  return suggestNextSet(best, {
    exercise: exerciseId ? findExerciseById(exerciseId) : null,
    aging,
    ...(readiness ? { readiness } : {}),
    // План сесії програми (5×5) сильніший за діапазон каталогу.
    targetReps: programPlanTargetReps(programRef),
  });
}

/**
 * Підказка ваги й повторів у момент запису підходу.
 *
 * Це підказка, а не автомат: значення підставляється в поле лише по тапу і
 * його можна перебити. Прогресія подвійна (спершу повтори, потім вага) і в
 * режимі повернення вагу не піднімає — обидва рішення живуть у домені
 * (`suggestNextSet`), тут лише виклик і копія.
 *
 * Мʼякий режим вмикає і пауза, і свіже зняття позначки травми
 * (`last._injuryClearedAt`, 21 день, E-5 з ADR-0083) — так само, як на
 * сторінці вправи. Активна позначка болю має власне попередження у
 * `WorkoutItemRecoveryChip` поруч.
 */
export function WorkoutItemNextSetHint({
  last,
  exerciseId,
  isReadOnly,
  readiness,
  programRef,
  onApply,
}: WorkoutItemNextSetHintProps) {
  if (isReadOnly) return null;
  const suggestion = computeNextSetSuggestion({
    last,
    exerciseId,
    readiness,
    programRef,
  });
  if (!suggestion) return null;

  const t = messages.fizruk.nextSetHint;
  const reason = suggestion.returnReason
    ? RETURN_REASON_TEXT[suggestion.returnReason]
    : null;
  const softNote = suggestion.softMode
    ? `${t.softPrefix} ${reason ?? t.softFallback}`
    : `${t.targetPrefix} ${suggestion.targetReps.min}-${suggestion.targetReps.max} ${t.targetSuffix}`;
  // Коли готовність відкрила другий варіант, підпис пояснює саме її: інакше
  // поруч із двома кнопками стояла б підказка про цільовий діапазон, яка до
  // вибору не має стосунку.
  const note =
    suggestion.secondOption === "easier"
      ? t.easierNote
      : suggestion.secondOption === "harder"
        ? t.harderNote
        : softNote;

  const second =
    suggestion.secondOption === "easier" &&
    suggestion.easedWeightKg !== undefined &&
    suggestion.easedReps !== undefined
      ? {
          variant: "easier" as const,
          weightKg: suggestion.easedWeightKg,
          reps: suggestion.easedReps,
          label: t.easierPrefix,
        }
      : suggestion.secondOption === "harder" &&
          suggestion.altWeightKg !== undefined &&
          suggestion.altReps !== undefined
        ? {
            variant: "harder" as const,
            weightKg: suggestion.altWeightKg,
            reps: suggestion.altReps,
            label: t.harderPrefix,
          }
        : null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onApply(suggestion.weightKg, suggestion.reps, "planned")}
        className="focus-ring min-h-[44px] rounded-lg border border-line bg-panelHi px-3 text-style-caption text-text font-semibold transition-colors hover:bg-panelHi"
      >
        {`${t.prefix} ${fmt(suggestion.weightKg, 1)}\u202F${t.kgUnit} × ${suggestion.reps}`}
      </button>
      {second && (
        <button
          type="button"
          onClick={() => onApply(second.weightKg, second.reps, second.variant)}
          className="focus-ring min-h-[44px] rounded-lg border border-line bg-transparent px-3 text-style-caption text-subtle font-semibold transition-colors hover:bg-panelHi"
        >
          {`${second.label} ${fmt(second.weightKg, 1)} ${t.kgUnit} × ${second.reps}`}
        </button>
      )}
      <span className="text-style-caption text-subtle">{note}</span>
      {readiness?.sleep == null && readiness?.soreness == null && (
        <span className="w-full text-style-caption text-subtle">
          {t.noReadiness}
        </span>
      )}
    </div>
  );
}
