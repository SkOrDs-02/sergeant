/**
 * Last validated: 2026-08-08
 * Status: Active
 */
import type { WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { formatDateShort } from "@shared/lib/time/formatDate";
import {
  formatClockMinSec,
  formatDistanceHuman,
  formatMeasureSets,
  formatSetSeconds,
} from "../../lib/measureFormat";
import { calcCardioMetrics } from "./activeWorkoutLib";
import { isSetCompleted } from "@sergeant/fizruk-domain/domain";

import type { LastExerciseItem } from "../../pages/Workouts.types";
import { deriveWorkoutTitle } from "@sergeant/fizruk-domain";
export type LastByExerciseEntry = LastExerciseItem;
export function referenceLabel(entry: LastByExerciseEntry) {
  const day = entry._programRef;
  return [
    entry._startedAt ? formatDateShort(new Date(entry._startedAt)) : null,
    day
      ? (deriveWorkoutTitle({ programRef: day })?.title ??
        "День програми " + (day.slot + 1))
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function SetReference({
  source,
  canSwitch,
  missing,
  selected,
  toggle,
}: {
  source: LastByExerciseEntry | undefined;
  canSwitch: boolean;
  missing: boolean;
  selected: boolean;
  toggle: () => void;
}) {
  if (!missing && !source?._startedAt) return null;
  return (
    <div className="text-style-caption text-muted">
      {source?._startedAt && (
        <p aria-live="polite">
          {messages.fizruk.historyDay.previous} · {referenceLabel(source)}
        </p>
      )}
      {missing && <p>{messages.fizruk.historyDay.noSets}</p>}
      {canSwitch && (
        <div className="flex flex-wrap gap-2">
          {["Остання сесія", "Цей день програми"].map((label, i) => (
            <button
              key={label}
              type="button"
              className="min-h-[44px] px-2 focus-ring aria-pressed:font-semibold aria-pressed:underline"
              aria-pressed={Boolean(i) === selected}
              onClick={() => {
                if (Boolean(i) !== selected) toggle();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface WorkoutItemLastTimeHintProps {
  last: LastByExerciseEntry | undefined;
}

/**
 * Виконані підходи минулої сесії — джерело «було» в рядках підходів.
 * Критерій єдиний для модуля (`isSetCompleted`, `setCompletion.ts` у
 * домені): рядок лише з вагою (посів старту програми, якого не зробили) не
 * стає підказкою «60×0». Exported so `WorkoutItemCard` can reuse it to
 * compute the per-row "було" ghost values.
 */
export function filterNonEmptyStrengthSets(
  sets: WorkoutSet[] | undefined,
  item?: WorkoutItem,
): WorkoutSet[] {
  // З `item` — правило його типу виміру (секунди, метри); без — повторення.
  return (sets || []).filter((s) => isSetCompleted(s, item));
}

/**
 * "Минулого разу …" hint rendered above a `WorkoutItemCard`. Extracted
 * out of the card to keep that file under the 600-line module cap
 * (Hard Rule #18) — purely presentational, no state of its own.
 *
 * Strength items render nothing here since the redesign (2026-08):
 * the "було" value now lives per-row as a tap-to-fill ghost next to
 * each set (see `WorkoutSetRow` + `filterNonEmptyStrengthSets` above),
 * so the old amber-free caption line above the title would just be a
 * duplicate. Time/distance items have no per-row equivalent, so they
 * keep this compact hint.
 */
export function WorkoutItemLastTimeHint({
  last,
}: WorkoutItemLastTimeHintProps) {
  if (!last) return null;
  if (last.type === "strength") return null;
  const text =
    formatMeasureSets(last) ??
    (last.type === "distance"
      ? (() => {
          const m = calcCardioMetrics(last.distanceM, last.durationSec);
          const dist = formatDistanceHuman(last.distanceM ?? 0);
          return m
            ? `${dist} · ${m.pace}`
            : `${dist} за ${formatClockMinSec(last.durationSec ?? 0)}`;
        })()
      : formatSetSeconds(last.durationSec ?? 0));
  if (!text) return null;
  return (
    <div className="text-style-caption text-subtle mb-1">
      {messages.fizruk.lastTimeHint.label}{" "}
      {last._startedAt ? `(${formatDateShort(new Date(last._startedAt))})` : ""}
      : {text}
    </div>
  );
}
