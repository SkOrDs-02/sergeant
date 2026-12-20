/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useMemo } from "react";
import {
  findSubstituteExercises,
  recoveryConflictsForExercise,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { cn } from "@shared/lib/ui/cn";
import { useExerciseCatalog } from "../../hooks/useExerciseCatalog";
import type { ReplacementExercise } from "../../lib/sessionItemOps";
import { summarizeRecoveryChip } from "../workouts/WorkoutItemRecoveryChip";
import { messages } from "@shared/i18n/uk";

const copy = messages.fizruk.sessionReorder;

export interface ReplaceExerciseSheetProps {
  open: boolean;
  /** Вправа, яку замінюємо. */
  item: WorkoutItem | null;
  /** `exerciseId` усіх вправ сесії: їх не пропонуємо вдруге. */
  sessionExerciseIds: readonly string[];
  /** `exerciseId` вправ з історії людини. */
  doneExerciseIds: readonly string[];
  recBy: Record<string, unknown>;
  injurySites: ReadonlySet<InjurySiteId>;
  onPick: (exercise: ReplacementExercise) => void;
  /** Відкрити наявний пікер каталогу в режимі заміни. */
  onBrowseCatalog?: (() => void) | undefined;
  onClose: () => void;
}

function SubstituteList({
  item,
  sessionExerciseIds,
  doneExerciseIds,
  recBy,
  injurySites,
  onPick,
}: Pick<
  ReplaceExerciseSheetProps,
  "sessionExerciseIds" | "doneExerciseIds" | "recBy" | "injurySites" | "onPick"
> & { item: WorkoutItem }) {
  const { exercises, musclesUk } = useExerciseCatalog();
  const matches = useMemo(
    () =>
      findSubstituteExercises(item, exercises, {
        excludeIds: sessionExerciseIds,
        doneExerciseIds,
        // Біль у зоні й червоне відновлення: не першими (чип лишається).
        deprioritizeIds: exercises
          .filter(
            (e) =>
              recoveryConflictsForExercise(
                e,
                recBy as Parameters<typeof recoveryConflictsForExercise>[1],
                injurySites,
              ).hasHardBlock,
          )
          .map((e) => e.id),
      }),
    [item, exercises, sessionExerciseIds, doneExerciseIds, recBy, injurySites],
  );

  if (matches.length === 0) {
    return (
      <div className="rounded-panel bg-panel px-4 py-8 text-center">
        <div className="text-style-label text-text">
          {copy.replaceEmptyTitle}
        </div>
        <div className="mt-1 text-style-caption text-subtle">
          {copy.replaceEmptyBody}
        </div>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel bg-panel">
      {matches.map(({ exercise, doneBefore }) => {
        const name = exercise.name?.uk || exercise.name?.en || exercise.id;
        const muscles = (exercise.muscles?.primary ?? [])
          .map((id) => musclesUk[id] || id)
          .join(", ");
        const rec = summarizeRecoveryChip(
          {
            exerciseId: exercise.id,
            musclesPrimary: exercise.muscles?.primary ?? [],
            musclesSecondary: exercise.muscles?.secondary ?? [],
          } as WorkoutItem,
          recBy,
          injurySites,
        );
        const sub = [muscles, doneBefore ? copy.doneBefore : null]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={exercise.id}>
            <button
              type="button"
              aria-label={`${copy.replace}: ${name}`}
              onClick={() => onPick(exercise)}
              className="focus-ring flex min-h-[56px] w-full flex-col justify-center px-3 py-2 text-left transition-colors hover:bg-panelHi"
            >
              <span className="truncate text-style-label font-semibold text-text">
                {name}
              </span>
              {sub ? (
                <span className="mt-0.5 truncate text-style-caption text-subtle">
                  {sub}
                </span>
              ) : null}
              {rec ? (
                <span
                  className={cn(
                    "mt-0.5 truncate text-style-caption font-semibold",
                    rec.tone === "red"
                      ? "text-danger-strong dark:text-danger"
                      : "text-subtle",
                  )}
                >
                  {rec.label}
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Аркуш «Замінити вправу»: схожі за primary-мʼязами вправи каталогу
 * (спершу точніший збіг, потім ті, що людина вже робила) і вхід у каталог.
 * CTA у слоті `footer` (apps/web/AGENTS.md: трей тостів і клавіатура).
 */
export function ReplaceExerciseSheet({
  open,
  item,
  onBrowseCatalog,
  onClose,
  ...rest
}: ReplaceExerciseSheetProps) {
  return (
    <Sheet
      open={open && Boolean(item)}
      returnFocusFallback={() =>
        item
          ? document.getElementById(`session-exercise-menu-${item.id}`)
          : null
      }
      onClose={onClose}
      title={copy.replaceSheetTitle}
      description={
        item ? `${item.nameUk}. ${copy.replaceSheetHint}` : undefined
      }
      footer={
        onBrowseCatalog ? (
          <Button
            variant="outline"
            tone="neutral"
            className="h-11 w-full"
            onClick={onBrowseCatalog}
          >
            {copy.pickFromCatalog}
          </Button>
        ) : undefined
      }
    >
      {item ? <SubstituteList item={item} {...rest} /> : null}
    </Sheet>
  );
}
