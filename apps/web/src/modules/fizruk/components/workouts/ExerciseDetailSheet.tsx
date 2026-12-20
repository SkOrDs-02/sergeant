import type {
  recoveryConflictsForExercise as recoveryConflictsForExerciseFn,
  Workout,
  WorkoutItem,
} from "@sergeant/fizruk-domain";
import { useState } from "react";
import { FizrukData } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { WorkoutItemTypeSwitcher } from "./WorkoutItemTypeSwitcher";
import { useExerciseMeasurePrefs } from "../../hooks/useExerciseMeasurePrefs";
import { ExercisePhotoViewer } from "./ExercisePhotoViewer";
import { buildFizrukPath } from "../../lib/fizrukRouter";

type RecExerciseFn = typeof recoveryConflictsForExerciseFn;
type RecoveryByMap = Parameters<RecExerciseFn>[1];
type InjurySites = NonNullable<Parameters<RecExerciseFn>[2]>;

type ToastApi = {
  warning?: (msg: string) => void;
};

type ExerciseDetailSheetProps = {
  selected: FizrukData.RawExerciseDef | null | undefined;
  onClose: () => void;
  mode: "log" | "catalog";
  musclesUk: Record<string, string>;
  primaryGroupsUk?: Record<string, string>;
  equipmentUk?: Record<string, string>;
  /** `injurySites` — активні позначки травми (ADR-0083), див. каталог. */
  rec: { by: RecoveryByMap; injurySites: InjurySites } | null | undefined;
  recoveryConflictsForExercise: RecExerciseFn;
  activeWorkoutId: string | null | undefined;
  activeWorkout: Workout | null | undefined;
  onReplace?: ((ex: FizrukData.RawExerciseDef) => void) | undefined;
  addExerciseToActive: (ex: FizrukData.RawExerciseDef) => void;
  onDeleteRequest: () => void;
  toast?: ToastApi;
  onNavigate?: ((target: string) => void) | undefined;
  /**
   * Optional — when supplied AND `activeWorkout` already logs `selected`
   * as an item, the sheet renders the "Тип" switcher for that item
   * (moved here from `WorkoutItemCard` in the 2026-08 redesign, item 5:
   * the type control was the single biggest widget on the card despite
   * changing once per exercise or never). Same signature as the
   * `updateItem` already threaded through `WorkoutJournalSection` →
   * `WorkoutItemsList` → `WorkoutItemCard` — pass `o.updateItem` from
   * `Workouts.tsx` to wire it up; omitting it just keeps the sheet's
   * pre-redesign behaviour (no type editing here).
   */
  updateItem?:
    | ((workoutId: string, itemId: string, patch: Partial<WorkoutItem>) => void)
    | undefined;
};

export function ExerciseDetailSheet({
  selected,
  onClose,
  mode,
  musclesUk,
  primaryGroupsUk = {},
  equipmentUk = {},
  rec,
  recoveryConflictsForExercise,
  activeWorkoutId,
  activeWorkout,
  onReplace,
  addExerciseToActive,
  onDeleteRequest,
  toast,
  onNavigate,
  updateItem,
}: ExerciseDetailSheetProps) {
  // Вище раннього `return null`: хук не можна викликати умовно.
  const [viewerOpen, setViewerOpen] = useState(false);
  const { rememberMeasure } = useExerciseMeasurePrefs();

  if (!selected) return null;

  const activeItem =
    mode === "log" && !onReplace
      ? (activeWorkout?.items.find((i) => i.exerciseId === selected.id) ?? null)
      : null;

  const cf = recoveryConflictsForExercise(selected, rec?.by, rec?.injurySites);
  const isCustom =
    Boolean(selected["_custom"]) ||
    selected["source"] === "manual" ||
    String(selected.id || "").startsWith("custom_");

  // Loosely-typed/legacy fields surfaced via the catalog's `[key: string]:
  // unknown` index signature. Narrow them once at the top so the JSX below
  // stays clean.
  const level =
    typeof selected["level"] === "string" ? selected["level"] : null;
  const images = FizrukData.exerciseImagePaths(selected.id);
  const exerciseTitle = selected.name?.uk || selected.name?.en || "Вправа";
  const equipmentLabels: string[] = Array.isArray(selected["equipmentUk"])
    ? (selected["equipmentUk"] as string[]).filter(
        (eq) => typeof eq === "string",
      )
    : Array.isArray(selected.equipment)
      ? selected.equipment
          .filter((eq): eq is string => typeof eq === "string")
          .map((eq) => equipmentUk[eq] || eq)
      : [];
  const tips: string[] = Array.isArray(selected["tips"])
    ? (selected["tips"] as string[]).filter((t) => typeof t === "string")
    : [];

  const description = (
    <>
      Основна група:{" "}
      <span className="font-semibold text-muted">
        {selected.primaryGroupUk ||
          primaryGroupsUk[selected.primaryGroup] ||
          selected.primaryGroup}
      </span>
      {level ? (
        <>
          {" "}
          · рівень: <span className="font-semibold text-muted">{level}</span>
        </>
      ) : null}
    </>
  );

  return (
    <Sheet
      open={!!selected}
      onClose={onClose}
      title={selected?.name?.uk || selected?.name?.en}
      description={description}
      panelClassName="fizruk-sheet"
      zIndex={100}
    >
      {cf?.hasWarning && (
        <div className="mb-4 rounded-panel border border-line bg-panelHi px-3 py-2.5 text-xs text-text leading-snug">
          {cf.injury.blocked ? (
            <div className="font-semibold">
              Ти позначив біль. Навантажувати цю групу не раджу.
            </div>
          ) : null}
          {cf.red?.length ? (
            <div>
              <span className="font-semibold">Рано:</span>{" "}
              {cf.red.map((x) => x.label).join(", ")}
            </div>
          ) : null}
          {cf.yellow?.length ? (
            <div className="mt-1">
              <span className="font-semibold">Краще почекати:</span>{" "}
              {cf.yellow.map((x) => x.label).join(", ")}
            </div>
          ) : null}
        </div>
      )}

      {images.length > 0 && (
        <div className="mb-4 -mx-5 px-5 overflow-x-auto no-scrollbar">
          <div className="flex gap-3">
            {images.map((src, i) => (
              <button
                key={src}
                type="button"
                className="shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fizruk"
                onClick={() => setViewerOpen(true)}
                aria-label={`${exerciseTitle}: відкрити перегляд, кадр ${i + 1}`}
              >
                <img
                  src={src}
                  alt={exerciseTitle}
                  loading="lazy"
                  decoding="async"
                  width="160"
                  height="160"
                  className="h-40 w-40 rounded-panel object-cover border border-line bg-bg"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {selected.description && (
        <div className="mb-4 space-y-2">
          <SectionHeading as="div" size="xs" variant="fizruk">
            Техніка
          </SectionHeading>
          <p className="text-style-body text-text leading-relaxed">
            {selected.description}
          </p>
        </div>
      )}

      {images.length === 0 && !selected.description && tips.length === 0 && (
        <p className="mb-4 text-style-body text-subtle leading-relaxed">
          Опису немає, лише мʼязи й обладнання.
        </p>
      )}

      <div className="space-y-2">
        <SectionHeading as="div" size="xs" variant="fizruk">
          Мʼязи
        </SectionHeading>
        <div className="flex flex-wrap gap-1.5">
          {(selected?.muscles?.primary || []).map((m) => (
            <span
              key={m}
              className="text-xs px-3 py-1.5 rounded-lg border border-line bg-bg text-muted font-semibold"
            >
              {musclesUk?.[m] || m} · основний
            </span>
          ))}
          {(selected?.muscles?.secondary || []).map((m) => (
            <span
              key={m}
              className="text-xs px-3 py-1.5 rounded-lg border border-line bg-bg text-subtle font-semibold"
            >
              {musclesUk?.[m] || m}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <SectionHeading as="div" size="xs" variant="fizruk">
          Обладнання
        </SectionHeading>
        <div className="flex flex-wrap gap-1.5">
          {equipmentLabels.map((eq) => (
            <span
              key={eq}
              className="text-xs px-3 py-1.5 rounded-lg border border-line bg-bg text-muted font-semibold"
            >
              {eq}
            </span>
          ))}
        </div>
      </div>

      {images.length === 0 && (
        <a
          href={`https://www.google.com/search?q=${encodeURIComponent(selected.name.uk)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-lg border border-border-strong bg-panel px-6 text-style-label-lg font-semibold text-text motion-safe:transition-all motion-safe:duration-base motion-safe:ease-smooth hover:border-brand-200 hover:bg-panelHi focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          Знайти в інтернеті
        </a>
      )}

      {tips.length ? (
        <div className="mt-4">
          <SectionHeading as="div" size="xs" className="mb-2" variant="fizruk">
            Підказки
          </SectionHeading>
          <ul className="space-y-1.5">
            {tips.map((t) => (
              <li key={t} className="text-style-body text-text leading-relaxed">
                <span className="text-muted font-bold mr-2">•</span>
                {t}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {isCustom && (
        <div className="mt-4">
          <Button
            variant="soft"
            tone="danger"
            className="w-full h-12"
            onClick={onDeleteRequest}
          >
            Видалити з каталогу
          </Button>
        </div>
      )}

      {activeItem && updateItem && activeWorkout && (
        <div className="mt-4">
          <WorkoutItemTypeSwitcher
            item={activeItem}
            isReadOnly={Boolean(activeWorkout.endedAt)}
            onChange={(patch) =>
              updateItem(activeWorkout.id, activeItem.id, patch)
            }
            onMeasureChosen={(m) => {
              if (activeItem.exerciseId) {
                rememberMeasure(activeItem.exerciseId, m);
              }
            }}
          />
        </div>
      )}

      {mode === "log" && (
        <Button
          type="button"
          className="w-full h-12 mt-5 bg-text text-bg border-line hover:bg-panelHi dark:text-bg dark:hover:bg-panelHi"
          onClick={() => {
            if (!activeWorkoutId) {
              toast?.warning?.("Спочатку натисни «Почати тренування».");
              return;
            }
            if (activeWorkout?.endedAt) {
              toast?.warning?.(
                "Це тренування вже завершено. Обери чернетку або створи нове.",
              );
              return;
            }
            if (onReplace) {
              onReplace(selected);
              onClose();
              return;
            }
            if (cf.injury.blocked) {
              toast?.warning?.(
                "Ти позначив біль у цій групі. Вправу додав, але навантажувати не раджу.",
              );
            }
            addExerciseToActive(selected);
            onClose();
          }}
        >
          {onReplace
            ? messages.fizruk.sessionReorder.replace
            : "+ Додати в активне тренування"}
        </Button>
      )}

      <div
        className={`mt-5 grid gap-2 ${onNavigate ? "grid-cols-2" : "grid-cols-1"}`}
      >
        <Button variant="outline" className="h-12" onClick={onClose}>
          Закрити
        </Button>
        {onNavigate && (
          <Button
            variant="outline"
            className="h-12"
            onClick={() => {
              onNavigate(buildFizrukPath("exercise", selected.id));
              onClose();
            }}
          >
            Детальніше
          </Button>
        )}
      </div>

      {viewerOpen && (
        <ExercisePhotoViewer
          open
          onClose={() => setViewerOpen(false)}
          images={images}
          title={exerciseTitle}
        />
      )}
    </Sheet>
  );
}
