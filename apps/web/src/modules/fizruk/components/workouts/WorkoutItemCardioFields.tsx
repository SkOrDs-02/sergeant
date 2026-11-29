/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { useState } from "react";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import {
  formatProgramExercisePlan,
  programPlanForWorkoutItem,
} from "@sergeant/fizruk-domain";
import { findExerciseById } from "@sergeant/fizruk-domain/data";
import { Input } from "@shared/components/ui/Input";
import { clampNumericInput } from "@shared/lib/format/numberInput";
import { messages } from "@shared/i18n/uk";
import { MAX_DISTANCE_M, MAX_DURATION_SEC } from "../../lib/numericBounds";
import { joinDuration, splitDuration } from "../../lib/measureFormat";
import { sessionExtraCopy } from "../../lib/sessionExtraCopy";
import { calcCardioMetrics } from "./activeWorkoutLib";

export interface WorkoutItemCardioFieldsProps {
  it: WorkoutItem;
  activeWorkout: Workout;
  isReadOnly: boolean;
  updateItem: (
    workoutId: string,
    itemId: string,
    patch: Partial<WorkoutItem>,
  ) => void;
}

const INPUT_CLASS =
  "tabular-nums read-only:opacity-70 read-only:cursor-not-allowed";

/**
 * Тривалість двома полями «хв» і «с»: людина думає «45 хвилин», а не «2700
 * секунд». Зберігання лишається в секундах (`durationSec`); секунди понад 59
 * переносяться в хвилини.
 */
function DurationFields({
  value,
  readOnly,
  onChange,
}: {
  value: number | undefined;
  readOnly: boolean;
  onChange: (sec: number) => void;
}) {
  const c = sessionExtraCopy.cardio;
  const { min, sec } = splitDuration(value ?? 0);
  const commit = (m: number, s: number) =>
    onChange(Math.min(joinDuration(m, s), MAX_DURATION_SEC));
  return (
    <div className="grid grid-cols-2 gap-2">
      <Input
        className={INPUT_CLASS}
        type="number"
        inputMode="numeric"
        placeholder={c.minPlaceholder}
        min={0}
        aria-label={c.minutesAria}
        value={min || ""}
        readOnly={readOnly}
        onFocus={(e) => e.target.select()}
        onChange={(e) =>
          commit(clampNumericInput(e.target.value, MAX_DURATION_SEC / 60), sec)
        }
      />
      <Input
        className={INPUT_CLASS}
        type="number"
        inputMode="numeric"
        placeholder={c.secPlaceholder}
        min={0}
        aria-label={c.secondsAria}
        value={sec || ""}
        readOnly={readOnly}
        onFocus={(e) => e.target.select()}
        onChange={(e) =>
          commit(min, clampNumericInput(e.target.value, MAX_DURATION_SEC))
        }
      />
    </div>
  );
}

const kmToText = (meters: number | undefined): string =>
  meters ? String(meters / 1000).replace(".", ",") : "";

const textToMeters = (text: string): number => {
  const km = Number(text.replace(",", "."));
  return Number.isFinite(km) && km > 0
    ? Math.min(Math.round(km * 1000), MAX_DISTANCE_M)
    : 0;
};

/**
 * Дистанція в кілометрах з десятковою комою; зберігання в метрах. Чернетку
 * не переформатовуємо під час набору («0» не стирається, «5,2555» не стрибає
 * на «5,256»); канонічний вигляд ставимо на blur.
 */
function DistanceKmField({
  meters,
  readOnly,
  onChange,
}: {
  meters: number | undefined;
  readOnly: boolean;
  onChange: (m: number) => void;
}) {
  const c = sessionExtraCopy.cardio;
  const [text, setText] = useState(() => kmToText(meters));
  const [lastMeters, setLastMeters] = useState(meters);
  if (lastMeters !== meters) {
    setLastMeters(meters);
    // Зовнішня зміна (відкат, інший пристрій) переписує чернетку; відлуння
    // власного вводу ні.
    if (textToMeters(text) !== (meters ?? 0)) setText(kmToText(meters));
  }
  return (
    <Input
      className={INPUT_CLASS}
      type="text"
      inputMode="decimal"
      placeholder={c.kmPlaceholder}
      aria-label={c.kmAria}
      value={text}
      readOnly={readOnly}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^[\d.,]*$/.test(raw)) return;
        setText(raw);
        onChange(textToMeters(raw));
      }}
      onBlur={() => setText(kmToText(textToMeters(text)))}
    />
  );
}

/**
 * Time / distance inputs of a non-strength item. Split out of
 * `WorkoutItemCard` so the strength half (set rows) stays under the
 * 600-line cap (Hard Rule #18) after the 2026-09 session redesign.
 */
export function WorkoutItemCardioFields({
  it,
  activeWorkout,
  isReadOnly,
  updateItem,
}: WorkoutItemCardioFieldsProps) {
  const ss = messages.fizruk.session;
  const cardioMetrics =
    it.type === "distance"
      ? calcCardioMetrics(it.distanceM, it.durationSec)
      : null;

  const durationInput = (
    <DurationFields
      value={it.durationSec}
      readOnly={isReadOnly}
      onChange={(durationSec) =>
        updateItem(activeWorkout.id, it.id, { durationSec })
      }
    />
  );

  if (it.type === "time") {
    // Утримання з програми: план «3×20–40 с», а поле одне на всю вправу —
    // секунд на підхід модель поки не має (спека типу виміру вправи).
    const plan = programPlanForWorkoutItem(
      activeWorkout.programRef,
      it.exerciseId ? findExerciseById(it.exerciseId) : null,
    );
    const timedPlan = plan?.kind === "time" ? plan : null;
    return (
      <div className="mt-2 space-y-1.5">
        {durationInput}
        <div className="text-style-caption text-subtle">
          {timedPlan
            ? `${ss.timedPlanPrefix} ${formatProgramExercisePlan(timedPlan)}, ${ss.timedPlanTotalHint}`
            : ss.cardioTimeHint}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2">
      <DistanceKmField
        meters={it.distanceM}
        readOnly={isReadOnly}
        onChange={(distanceM) =>
          updateItem(activeWorkout.id, it.id, { distanceM })
        }
      />
      {durationInput}
      {cardioMetrics && (
        <div className="flex items-baseline gap-4 text-style-caption text-subtle">
          <span>
            {ss.cardioPace}{" "}
            <span className="text-style-label text-text tabular-nums">
              {cardioMetrics.pace}
            </span>
          </span>
          <span>
            {ss.cardioSpeed}{" "}
            <span className="text-style-label text-text tabular-nums">
              {cardioMetrics.speed}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}
