/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { useState } from "react";
import type {
  Workout,
  WorkoutGroup,
  WorkoutItem,
  WorkoutSet,
} from "@sergeant/fizruk-domain";
import {
  findExerciseById,
  type InjurySiteId,
} from "@sergeant/fizruk-domain/data";
import { itemMeasure, itemUsesSetRows } from "@sergeant/fizruk-domain/domain";
import { barbellPlatesMode, FizrukData } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import {
  DropdownMenu,
  type DropdownMenuItem,
} from "@shared/components/ui/DropdownMenu";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import type { RestTimerState } from "../../hooks/useFizrukRestSound";
import { ExerciseNoteRow, ExerciseNoteSheet } from "../exercise/ExerciseNote";
import { useExerciseNotes } from "../../hooks/useExerciseNotes";
import {
  showsMeasureTiles,
  WorkoutItemCard,
} from "../workouts/WorkoutItemCard";
import { useExerciseMeasurePrefs } from "../../hooks/useExerciseMeasurePrefs";
import {
  countDoneSets,
  groupMemberPosition,
  neighbourItems,
  setsProgressLabel,
} from "./sessionLib";

const copy = messages.fizruk.sessionReorder;

export interface SessionExerciseFocusProps {
  activeWorkout: Workout;
  it: WorkoutItem;
  items: WorkoutItem[];
  group: WorkoutGroup | null | undefined;
  isReadOnly: boolean;
  lastByExerciseId: Record<string, unknown>;
  recBy: Record<string, unknown>;
  /** Активні позначки травми (ADR-0083) для чипа відновлення. */
  injurySites: ReadonlySet<InjurySiteId>;
  updateItem: (
    workoutId: string,
    itemId: string,
    patch: Partial<WorkoutItem>,
  ) => void;
  setRestTimer: (state: RestTimerState | null) => void;
  getDefaultForGroup: (primaryGroup: string) => number;
  getDefaultForExercise?:
    ((exerciseId: string, primaryGroup: string) => number) | undefined;
  setDefaultForExercise?:
    ((exerciseId: string, sec: number) => void) | undefined;
  onDeleteSet: (
    workoutId: string,
    itemId: string,
    snapshot: WorkoutSet[],
  ) => void;
  onOpenItem: (itemId: string) => void;
  onRemoveItem: () => void;
  onUngroup: (() => void) | null;
  /** «Замінити вправу» в меню ⋯; `null` — пункту немає (read-only). */
  onReplace?: (() => void) | null | undefined;
  /** Є зараховані підходи: пункт показано вимкненим із поясненням. */
  replaceLocked?: boolean | undefined;
  onOpenInfo: (() => void) | null;
  onOpenStats: (() => void) | null;
  /** Ретро-сесія: без ✓ і відпочинку (див. `WorkoutItemCard.isRetro`). */
  isRetro?: boolean | undefined;
}

/**
 * Екран однієї вправи всередині сесії (спека `fizruk-active-session.md`,
 * рішення 2): шапка з фото, назвою, позицією «вправа 2 з 5 · 1 з 3
 * підходів» і меню ⋯; тіло — `WorkoutItemCard`; знизу стрілки на сусідні
 * вправи, щоб між вправами ходити без повернення в список.
 */
export function SessionExerciseFocus({
  activeWorkout,
  it,
  items,
  group,
  isReadOnly,
  lastByExerciseId,
  recBy,
  injurySites,
  updateItem,
  setRestTimer,
  getDefaultForGroup,
  getDefaultForExercise,
  setDefaultForExercise,
  onDeleteSet,
  onOpenItem,
  onRemoveItem,
  onUngroup,
  onReplace = null,
  replaceLocked = false,
  onOpenInfo,
  onOpenStats,
  isRetro = false,
}: SessionExerciseFocusProps) {
  const ss = messages.fizruk.session;
  // Тип, обраний у перемикачі, запамʼятовується і їде між пристроями
  // (спека типу виміру, Р-2).
  const { rememberMeasure } = useExerciseMeasurePrefs();
  const idx = items.findIndex((x) => x.id === it.id);
  const { prev, next } = neighbourItems(items, it.id);
  const pos = groupMemberPosition(it, group);
  const sets = it.sets || [];
  const image = it.exerciseId
    ? FizrukData.exerciseImagePaths(it.exerciseId)[0]
    : undefined;
  const [failedImage, setFailedImage] = useState<string | null>(null);

  // Аркуш дисків відкривають і рядок у картці, і меню ⋯. Стан привʼязано до
  // вправи: перехід на сусідню його закриває.
  const [platesFor, setPlatesFor] = useState<string | null>(null);
  const hasPlates =
    !isReadOnly &&
    !isRetro &&
    itemMeasure(it) === "weight_reps" &&
    barbellPlatesMode(
      it.exerciseId ? findExerciseById(it.exerciseId) : null,
    ) !== null;

  const [measureFor, setMeasureFor] = useState<string | null>(null);
  const canPickMeasure =
    !isReadOnly &&
    !(itemUsesSetRows(it) && countDoneSets(it) > 0) &&
    !showsMeasureTiles(it, lastByExerciseId);

  const { notes, saveNote } = useExerciseNotes();
  const exerciseId = it.exerciseId || null;
  const note = exerciseId ? (notes[exerciseId] ?? "") : "";
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const openNote = () => setNoteFor(it.id);

  const subline = itemUsesSetRows(it)
    ? `${ss.exerciseOf} ${idx + 1} ${ss.of} ${items.length} · ${setsProgressLabel(countDoneSets(it), sets.length)}`
    : `${ss.exerciseOf} ${idx + 1} ${ss.of} ${items.length}`;

  const menuItems: DropdownMenuItem[] = [
    ...(onOpenInfo
      ? [
          {
            type: "item" as const,
            id: "info",
            label: ss.aboutExercise,
            onSelect: onOpenInfo,
          },
        ]
      : []),
    ...(onOpenStats
      ? [
          {
            type: "item" as const,
            id: "stats",
            label: ss.exerciseStats,
            onSelect: onOpenStats,
          },
        ]
      : []),
    ...(exerciseId
      ? [
          {
            type: "item" as const,
            id: "note",
            label: note
              ? messages.fizruk.exerciseNote.edit
              : messages.fizruk.exerciseNote.add,
            onSelect: openNote,
          },
        ]
      : []),
    ...(canPickMeasure
      ? [
          {
            type: "item" as const,
            id: "measure",
            label: ss.recordMode,
            onSelect: () => setMeasureFor(it.id),
          },
        ]
      : []),
    ...(hasPlates
      ? [
          {
            type: "item" as const,
            id: "plates",
            label: messages.fizruk.plates.menuItem,
            onSelect: () => setPlatesFor(it.id),
          },
        ]
      : []),
    ...(onUngroup
      ? [
          {
            type: "item" as const,
            id: "ungroup",
            label: ss.ungroup,
            onSelect: onUngroup,
          },
        ]
      : []),
    ...(onReplace && !isReadOnly
      ? [
          {
            type: "item" as const,
            id: "replace",
            label: copy.replace,
            disabled: replaceLocked,
            description: replaceLocked ? copy.replaceLockedHint : undefined,
            onSelect: onReplace,
          },
        ]
      : []),
    ...(!isReadOnly
      ? [
          {
            type: "item" as const,
            id: "remove",
            label: ss.removeFromWorkout,
            destructive: true,
            onSelect: onRemoveItem,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3">
      <section
        aria-labelledby={`session-exercise-${it.id}`}
        className="rounded-panel bg-panel p-4"
      >
        <div className="flex items-center gap-3">
          {/* Слот лише з ілюстрацією: для вправи поза каталогом ілюстрацій
              (`exerciseImagePaths` → []) чи при збої завантаження тут був
              порожній білий квадрат (зйомка 2026-11-18, «Віс на
              перекладині»). Так само `ExerciseDetailSheet` ховає фото. */}
          {image && failedImage !== image ? (
            <div
              data-exercise-thumb
              className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-panelHi"
            >
              <img
                src={image}
                alt=""
                className="h-full w-full object-cover"
                loading="lazy"
                onError={() => setFailedImage(image)}
              />
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2
              id={`session-exercise-${it.id}`}
              className="flex items-center gap-2 text-style-label-lg font-bold leading-tight text-text"
            >
              {pos != null ? (
                <span className="rounded-md bg-panelHi px-1.5 text-style-caption font-bold text-text">
                  A{pos}
                </span>
              ) : null}
              <span className="truncate">{it.nameUk}</span>
            </h2>
            <div className="mt-0.5 text-style-caption text-subtle tabular-nums">
              {subline}
            </div>
          </div>
          <DropdownMenu
            ariaLabel={`${ss.moreActions}: ${it.nameUk}`}
            items={menuItems}
            placement="bottom-end"
            trigger={
              <Button
                variant="outline"
                tone="neutral"
                size="md"
                iconOnly
                type="button"
                id={`session-exercise-menu-${it.id}`}
                aria-label={`${ss.moreActions}: ${it.nameUk}`}
              >
                <Icon name="more-horizontal" size="md" aria-hidden />
              </Button>
            }
          />
        </div>
        {note ? (
          <div className="mt-1">
            <ExerciseNoteRow note={note} onEdit={openNote} />
          </div>
        ) : null}
        {exerciseId && noteFor === it.id ? (
          <ExerciseNoteSheet
            exerciseName={it.nameUk}
            note={note}
            onSave={(text) => saveNote(exerciseId, text)}
            onClose={() => setNoteFor(null)}
          />
        ) : null}
        <div className="mt-2">
          <WorkoutItemCard
            key={it.id}
            it={it}
            activeWorkout={activeWorkout}
            group={group}
            isReadOnly={isReadOnly}
            lastByExerciseId={lastByExerciseId}
            recBy={recBy}
            injurySites={injurySites}
            updateItem={updateItem}
            setRestTimer={setRestTimer}
            getDefaultForGroup={getDefaultForGroup}
            getDefaultForExercise={getDefaultForExercise}
            setDefaultForExercise={setDefaultForExercise}
            onDeleteSet={onDeleteSet}
            onMeasureChosen={rememberMeasure}
            isRetro={isRetro}
            hasNextExercise={Boolean(next)}
            platesOpen={platesFor === it.id}
            onPlatesOpenChange={(open) => setPlatesFor(open ? it.id : null)}
            measureOpen={measureFor === it.id}
            onMeasureClose={() => setMeasureFor(null)}
          />
        </div>
      </section>

      <nav
        aria-label={ss.neighboursAria}
        className="flex items-center justify-between gap-2"
      >
        {/* Сусіди — тиха дія рядка (`Button variant="text"` із шевроном у
            бік переходу, як «Поточний тиждень» у `WeeklyDigestCard`): гола
            назва праворуч не читалась як перехід (зйомка 2026-11-18).
            Кнопки без сусіда не рендеримо взагалі: вимкнений контрол із
            прочерком читався як зламаний елемент (браузерний прохід
            2026-09-11). Порожній `span` тримає другу кнопку праворуч. */}
        {prev ? (
          <Button
            variant="text"
            onClick={() => onOpenItem(prev.id)}
            aria-label={`${ss.prevExercise}: ${prev.nameUk}`}
            className="-ml-2 justify-start"
          >
            <Icon name="chevron-left" size="md" aria-hidden />
            <span className="truncate">{prev.nameUk}</span>
          </Button>
        ) : (
          <span />
        )}
        {next ? (
          <Button
            variant="text"
            onClick={() => onOpenItem(next.id)}
            aria-label={`${ss.nextExercise}: ${next.nameUk}`}
            className="-mr-2 justify-end"
          >
            <span className="truncate">{next.nameUk}</span>
            <Icon name="chevron-right" size="md" aria-hidden />
          </Button>
        ) : (
          <span />
        )}
      </nav>
    </div>
  );
}
