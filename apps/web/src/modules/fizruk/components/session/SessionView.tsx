/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { focusFallbackProps } from "@shared/lib/ui/focusFallback";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { SESSION_FOCUS_FALLBACK } from "./focusFallback";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import type {
  ChecklistItem,
  Workout,
  WorkoutGroup,
  WorkoutItem,
  WorkoutSet,
} from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import type { DropdownMenuItem } from "@shared/components/ui/DropdownMenu";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { messages } from "@shared/i18n/uk";
import { formatTimeHm } from "@shared/lib/time/formatDate";
import { useRestSettings } from "../../hooks/useRestSettings";
import { useScreenWakeLock } from "../../hooks/useScreenWakeLock";
import { useRestTimer } from "../../context/RestTimerContext";
import {
  makeDefaultWarmup,
  makeDefaultCooldown,
} from "../../hooks/useWorkouts";
import { trackFizrukRestTimerDone } from "../../lib/workoutTelemetry";
import { adjustRestTimerState } from "../../lib/restTimer";
import { Icon } from "@shared/components/ui/Icon";
import { uid } from "../workouts/activeWorkoutLib";
import { isSetDone } from "../workouts/WorkoutSetRow";
import { itemUsesSetRows } from "@sergeant/fizruk-domain/domain";
import { SessionTopBar } from "./SessionTopBar";
import { SessionDock } from "./SessionDock";
import { SessionExtrasRow } from "./SessionExtrasRow";
import { SessionExerciseList } from "./SessionExerciseList";
import { SessionExerciseFocus } from "./SessionExerciseFocus";
import { ReplaceExerciseSheet } from "./ReplaceExerciseSheet";
import { useFreshReplacements } from "../../hooks/useFreshReplacements";
import { useSessionItemEditing } from "../../hooks/useSessionItemEditing";
import {
  hasCountedProgress,
  groupSessionItems,
  type WorkoutPatch,
} from "../../lib/sessionItemOps";
import { createSetUndo, type ItemPatch } from "../../lib/restoreDeletedSet";
import {
  exercisesGenitiveWord,
  groupByItemId,
  sessionProgress,
  setsCountLabel,
} from "./sessionLib";

type WorkoutGroupType = "circuit" | "superset";
type WarmupField = "warmup" | "cooldown";

export interface SessionViewProps {
  activeWorkout: Workout;
  activeDuration: ReactNode;
  /** `workout/<id>/<itemId>` — вправа, відкрита на весь екран. */
  focusItemId?: string | undefined;
  pendingRetroEnd?: string | null | undefined;
  onPendingRetroEndChange?: ((iso: string) => void) | undefined;
  lastByExerciseId: Record<string, unknown>;
  recBy: Record<string, unknown>;
  /** Активні позначки травми (ADR-0083) для чипа відновлення. */
  injurySites: ReadonlySet<InjurySiteId>;
  removeItem: (workoutId: string, itemId: string) => void;
  updateItem: (workoutId: string, itemId: string, patch: ItemPatch) => void;
  updateWorkout: (id: string, patch: WorkoutPatch) => void;
  onFinishClick: () => void;
  onDeleteWorkout: () => void;
  /** «Згорнути» — назад на `/fizruk/workouts`, сесія живе далі. */
  onCollapse: () => void;
  /** `null` — назад до списку; id — відкрити вправу. */
  onOpenItem: (itemId: string | null) => void;
  onAddExercise: () => void;
  /** «Обрати з каталогу» в аркуші заміни: відкрити пікер у режимі заміни. */
  onBrowseCatalogForReplace?: ((itemId: string) => void) | undefined;
  onOpenExerciseInfo?: ((exerciseId: string) => void) | undefined;
  onOpenExerciseStats?: ((exerciseId: string) => void) | undefined;
}

/**
 * Оркестратор сесійного режиму: вирішує, що показати (список чи вправу),
 * тримає стан вибору для суперсету, ініціалізацію розминки/заминки,
 * undo для видаленого підходу і стан дока. Усі мутації йдуть через пропси
 * з `WorkoutJournalSection`; таймер відпочинку — з модульного контексту.
 */
export function SessionView({
  activeWorkout,
  activeDuration,
  focusItemId,
  pendingRetroEnd,
  onPendingRetroEndChange,
  lastByExerciseId,
  recBy,
  injurySites,
  removeItem,
  updateItem,
  updateWorkout,
  onFinishClick,
  onDeleteWorkout,
  onCollapse,
  onOpenItem,
  onAddExercise,
  onBrowseCatalogForReplace,
  onOpenExerciseInfo,
  onOpenExerciseStats,
}: SessionViewProps) {
  const ss = messages.fizruk.session;
  const nx = messages.fizruk.sessionExtra.nextExercise;
  const toast = useToast();
  const [prepareSetUndo] = useState(createSetUndo);
  const { restTimer, setRestTimer } = useRestTimer();
  const {
    getDefaultForGroup,
    getDefaultForExercise,
    setDefaultForExercise,
    keepScreenOn,
  } = useRestSettings();
  // Аркуш заміни для екрана вправи; для списку його тримає сам список.
  const [replaceFocusOpen, setReplaceFocusOpen] = useState(false);
  const [groupSelectMode, setGroupSelectMode] = useState(false);
  const [groupSelected, setGroupSelected] = useState<Set<string>>(
    () => new Set<string>(),
  );

  /**
   * AI-CONTEXT: на сьогодні тут ЗАВЖДИ `false`, і це не мертвий код, а
   * другий шар захисту. Єдиний виклик `SessionView` стоїть у
   * `WorkoutJournalSection.tsx` ПІСЛЯ раннього повернення
   * `if (activeWorkout.endedAt) return <WorkoutSummaryView …>`, тож у цю
   * панель завершене тренування не потрапляє. Інваріант пінить
   * `components/workouts/WorkoutJournalSection.extra.test.tsx` — обидва боки:
   * «renders WorkoutSummaryView instead of the editable panel» і
   * «renders SessionView for a non-ended workout».
   *
   * **Не знімай прапорець як недосяжний.** По-перше, він не всюди
   * недосяжний: `WorkoutItemTypeSwitcher` ділить той самий проп із
   * `ExerciseDetailSheet.tsx:279`, а ТОЙ аркуш живе на тому ж
   * route-owned екрані й бере `activeWorkout` напряму з оркестратора —
   * там `endedAt` цілком можливий (`useWorkoutsLifecycle.ts:76`
   * самоочищає id лише коли маршрут ним НЕ володіє). По-друге, тут
   * прапорець тримає рівно ту межу, заради якої існує: якщо маршрутизацію
   * колись послаблять, редагування підходів завершеного тренування має
   * лишитись закритим, а не тихо ожити.
   */
  const isReadOnly = Boolean(activeWorkout.endedAt);
  // Фз-1: екран не гасне, поки відкрита активна сесія. Вихід зі сесії й
  // «Завершити» розмонтовують цей екран і відпускають блокування.
  useScreenWakeLock(keepScreenOn && !isReadOnly);
  // Ретро-сесія: кінець уже введений у формі «Записати проведене» і чекає
  // кроку «Завершити». Людина не тренується зараз, тож відпочинку немає.
  const isRetro = !isReadOnly && Boolean(pendingRetroEnd);
  const items: WorkoutItem[] = activeWorkout.items || [];
  const groups: WorkoutGroup[] = useMemo(
    () => activeWorkout.groups || [],
    [activeWorkout.groups],
  );
  const groupOf = useMemo(() => groupByItemId(groups), [groups]);
  const focused = focusItemId
    ? (items.find((x) => x.id === focusItemId) ?? null)
    : null;
  const progress = sessionProgress(activeWorkout);
  // Режим вибору живе лише у СПИСКУ: на екрані вправи рядків-чекбоксів
  // немає, тож смуга вибору в доці діяла б на невидиму добірку. Саме
  // ПОХІДНИЙ стан, а не скидання в ефекті: навігація «вперед» у браузері
  // не проходить через жоден обробник, тож гасити прапорець нема де.
  // Умова саме по `focused`, а не по `focusItemId`: у неіснуючого id
  // рендериться список, і режим вибору там має працювати — так само, як
  // вирішує `canGroup` нижче (знахідки рев'ю 2026-09-11).
  const selectMode = groupSelectMode && !focused;
  const { moveItem, replaceItem } = useSessionItemEditing({
    workoutId: activeWorkout.id,
    items,
    recBy,
    injurySites,
    updateWorkout,
  });
  const sessionExerciseIds = useMemo(
    () => (activeWorkout.items || []).map((x) => x.exerciseId).filter(Boolean),
    [activeWorkout.items],
  );
  const doneExerciseIds = useMemo(
    () => Object.keys(lastByExerciseId),
    [lastByExerciseId],
  );

  const freshReplacements = useFreshReplacements({
    workout: activeWorkout,
    recBy,
    injurySites,
    doneExerciseIds,
  });

  const handleToggleGroupSelect = useCallback((itemId: string) => {
    setGroupSelected((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const enterSelectMode = useCallback(() => {
    setGroupSelectMode(true);
    setGroupSelected(new Set());
  }, []);

  const cancelSelectMode = useCallback(() => {
    setGroupSelectMode(false);
    setGroupSelected(new Set());
  }, []);

  const handleCreateGroup = useCallback(
    (type: WorkoutGroupType) => {
      if (groupSelected.size < 2 || groupSelected.size > 3) return;
      const itemIds = [...groupSelected];
      const newGroup: WorkoutGroup = {
        id: uid("g"),
        type,
        itemIds,
        restSec: 60,
      };
      const newGroups: WorkoutGroup[] = [
        ...groups.filter(
          (g) => !g.itemIds.some((id: string) => groupSelected.has(id)),
        ),
        newGroup,
      ];
      const order = groupSessionItems(activeWorkout.items, newGroups);
      updateWorkout(activeWorkout.id, order);
      setGroupSelected(new Set<string>());
      setGroupSelectMode(false);
    },
    [
      activeWorkout.id,
      activeWorkout.items,
      groupSelected,
      groups,
      updateWorkout,
    ],
  );

  const handleUngroup = useCallback(
    (groupId: string) => {
      updateWorkout(activeWorkout.id, {
        groups: groups.filter((g) => g.id !== groupId),
      });
    },
    [activeWorkout.id, groups, updateWorkout],
  );

  const handleChecklistToggle = useCallback(
    (field: WarmupField, itemId: string) => {
      const arr: ChecklistItem[] = (activeWorkout[field] || []).map(
        (x: ChecklistItem) => (x.id === itemId ? { ...x, done: !x.done } : x),
      );
      updateWorkout(activeWorkout.id, { [field]: arr });
    },
    [activeWorkout, updateWorkout],
  );

  const handleInitWarmup = useCallback(() => {
    updateWorkout(activeWorkout.id, { warmup: makeDefaultWarmup() });
  }, [activeWorkout.id, updateWorkout]);

  const handleInitCooldown = useCallback(() => {
    updateWorkout(activeWorkout.id, { cooldown: makeDefaultCooldown() });
  }, [activeWorkout.id, updateWorkout]);

  /**
   * Картка вже викликала `updateItem` з відфільтрованим масивом; тут лише
   * тост повертає лише видалений підхід. Уже
   * відправлена аналітика не відкочується (та сама політика, що й для
   * undo всього тренування).
   */
  const handleDeleteSet = useCallback(
    (workoutId: string, itemId: string, snapshot: WorkoutSet[]) => {
      const restore = prepareSetUndo(
        activeWorkout.items?.find((item) => item.id === itemId),
        snapshot,
      );
      showUndoToast(toast, {
        msg: "Підхід видалено",
        onUndo: () => {
          updateItem(workoutId, itemId, restore());
        },
      });
    },
    [activeWorkout.items, prepareSetUndo, toast, updateItem],
  );

  const skipRest = useCallback(() => {
    trackFizrukRestTimerDone("skipped");
    setRestTimer(null);
  }, [setRestTimer]);

  const adjustRest = useCallback(
    (seconds: number) =>
      setRestTimer((current) => {
        if (!current) return null;
        return adjustRestTimerState(current, seconds);
      }),
    [setRestTimer],
  );

  // Підпис під відліком у доку: який підхід далі (на екрані вправи) або
  // яка вправа наступна (у списку).
  const restHint = (() => {
    if (focused && itemUsesSetRows(focused)) {
      const sets = focused.sets || [];
      const nextIdx = sets.findIndex((s) => !isSetDone(s, focused));
      if (nextIdx !== -1) return `${ss.restNextSet} ${nextIdx + 1}`;
      const idx = items.findIndex((x) => x.id === focused.id);
      const next = items[idx + 1];
      // Без префікса «далі:» — у вузькій колонці дока він зрізав саму
      // назву вправи (браузерний прохід 2026-09-11).
      return next ? next.nameUk : null;
    }
    return null;
  })();

  // «Далі: <наступна вправа>» у доці: лише на екрані вправи й лише коли
  // сусід є (на останній вправі «Завершити» вже стоїть у верхній смузі).
  // Основною кнопка стає, коли всі підходи цієї вправи зараховані.
  const nextItem = focused
    ? (items[items.findIndex((x) => x.id === focused.id) + 1] ?? null)
    : null;
  const focusedSets = focused?.sets || [];
  const focusedAllDone =
    focused != null &&
    itemUsesSetRows(focused) &&
    focusedSets.length > 0 &&
    focusedSets.every((s) => isSetDone(s, focused));
  const goNext = nextItem ? () => onOpenItem(nextItem.id) : null;
  const nextLabel = nextItem ? `${nx.label} ${nextItem.nameUk}` : "";

  const topMenu: DropdownMenuItem[] =
    !isReadOnly && items.length >= 2 && !focused
      ? [
          {
            type: "item",
            id: "group",
            label: ss.groupIntoSuperset,
            onSelect: enterSelectMode,
          },
        ]
      : [];

  const groupCount = groupSelected.size;
  const groupDisabled = groupCount < 2 || groupCount > 3;

  return (
    <div className="page-tabbar-pad">
      <SessionTopBar
        duration={activeDuration}
        leftLabel={focused ? ss.backToList : ss.collapse}
        onLeft={focused ? () => onOpenItem(null) : onCollapse}
        onFinish={onFinishClick}
        menuItems={topMenu}
        onDeleteWorkout={onDeleteWorkout}
      />

      <div className="mx-auto mt-3 max-w-xl space-y-3 px-3">
        {focused ? (
          <SessionExerciseFocus
            key={`${focused.id}:${focused.exerciseId}`}
            activeWorkout={activeWorkout}
            it={focused}
            items={items}
            group={groupOf.get(focused.id)}
            isReadOnly={isReadOnly}
            lastByExerciseId={lastByExerciseId}
            recBy={recBy}
            injurySites={injurySites}
            updateItem={updateItem}
            setRestTimer={setRestTimer}
            getDefaultForGroup={getDefaultForGroup}
            getDefaultForExercise={getDefaultForExercise}
            setDefaultForExercise={setDefaultForExercise}
            onDeleteSet={handleDeleteSet}
            onOpenItem={(id) => onOpenItem(id)}
            onRemoveItem={() => {
              removeItem(activeWorkout.id, focused.id);
              onOpenItem(null);
            }}
            onUngroup={(() => {
              const g = groupOf.get(focused.id);
              return g && !isReadOnly ? () => handleUngroup(g.id) : null;
            })()}
            onReplace={isReadOnly ? null : () => setReplaceFocusOpen(true)}
            replaceLocked={hasCountedProgress(
              focused,
              (st) => isSetDone(st, focused),
              itemUsesSetRows(focused),
            )}
            onOpenInfo={
              focused.exerciseId && onOpenExerciseInfo
                ? () => onOpenExerciseInfo(focused.exerciseId as string)
                : null
            }
            onOpenStats={
              focused.exerciseId && onOpenExerciseStats
                ? () => onOpenExerciseStats(focused.exerciseId as string)
                : null
            }
            isRetro={isRetro}
          />
        ) : (
          <>
            <div className="text-style-caption text-subtle tabular-nums">
              {ss.startedAt} {formatTimeHm(new Date(activeWorkout.startedAt))} ·{" "}
              <span className="font-semibold text-text">
                {progress.exercisesDone} {ss.of} {progress.exercisesTotal}
              </span>{" "}
              {exercisesGenitiveWord(progress.exercisesTotal)} ·{" "}
              <span className="font-semibold text-text">
                {setsCountLabel(progress.setsDone)}
              </span>
            </div>
            <SessionExtrasRow
              activeWorkout={activeWorkout}
              updateWorkout={updateWorkout}
              pendingRetroEnd={pendingRetroEnd}
              onPendingRetroEndChange={onPendingRetroEndChange}
              onToggleChecklist={handleChecklistToggle}
              onInitWarmup={handleInitWarmup}
              onInitCooldown={handleInitCooldown}
            />
            {selectMode && (
              <div className="text-style-caption text-subtle">
                {ss.selectHint}
              </div>
            )}
            <SessionExerciseList
              items={items}
              groupOf={groupOf}
              isReadOnly={isReadOnly}
              lastByExerciseId={lastByExerciseId}
              recBy={recBy}
              injurySites={injurySites}
              onOpenItem={(id) => onOpenItem(id)}
              onAddExercise={onAddExercise}
              selectMode={selectMode}
              selected={groupSelected}
              onToggleSelect={handleToggleGroupSelect}
              onMoveItem={moveItem}
              onReplaceItem={replaceItem}
              freshReplacements={freshReplacements}
              onBrowseCatalogForReplace={onBrowseCatalogForReplace}
            />
            {/* Дубля «Завершити тренування» внизу немає: верхня смуга
                липка, тож «Завершити» видно з будь-якої позиції списку
                (браузерний прохід 2026-09-11). */}
          </>
        )}
      </div>

      {focused ? (
        <ReplaceExerciseSheet
          open={replaceFocusOpen}
          item={focused}
          sessionExerciseIds={sessionExerciseIds}
          doneExerciseIds={doneExerciseIds}
          recBy={recBy}
          injurySites={injurySites}
          onClose={() => setReplaceFocusOpen(false)}
          onPick={(exercise) => {
            replaceItem(focused.id, exercise);
            setReplaceFocusOpen(false);
          }}
          onBrowseCatalog={
            onBrowseCatalogForReplace
              ? () => {
                  onBrowseCatalogForReplace(focused.id);
                  setReplaceFocusOpen(false);
                }
              : undefined
          }
        />
      ) : null}

      <SessionDock
        restTimer={restTimer}
        onSkipRest={skipRest}
        onAdjustRest={adjustRest}
        restHint={restHint}
        restNext={
          goNext && focusedAllDone && !isReadOnly
            ? { ariaLabel: nextLabel, onClick: goNext }
            : null
        }
      >
        {selectMode ? (
          <>
            <Button
              variant="outline"
              tone="neutral"
              className="h-11 flex-1"
              disabled={groupDisabled}
              onClick={() => handleCreateGroup("superset")}
            >
              {ss.makeSuperset} ({groupCount}/3)
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              className="h-11 flex-1"
              disabled={groupDisabled}
              onClick={() => handleCreateGroup("circuit")}
            >
              {ss.makeCircuit} ({groupCount}/3)
            </Button>
            <Button variant="ghost" className="h-11" onClick={cancelSelectMode}>
              {ss.cancelSelect}
            </Button>
          </>
        ) : isReadOnly ? (
          <Button
            variant="outline"
            className="h-11 flex-1"
            onClick={onCollapse}
          >
            {ss.collapse}
          </Button>
        ) : (
          // На порожньому списку «+ Вправа» несе hero-кнопка картки, тож
          // у доці її не дублюємо. Кнопки «Відпочинок» тут теж немає:
          // пресет із рекомендованим часом уже стоїть у ряду дій картки
          // вправи (обидва дублі — браузерний прохід 2026-09-11).
          items.length > 0 && (
            <>
              <Button
                variant="outline"
                tone="neutral"
                className={goNext ? "h-11 shrink-0" : "h-11 flex-1"}
                onClick={onAddExercise}
                {...focusFallbackProps(SESSION_FOCUS_FALLBACK)}
                aria-label={ss.addExerciseAria}
              >
                <Icon name="plus" size="sm" aria-hidden />
                {ss.addExercise}
              </Button>
              {goNext ? (
                <Button
                  variant={focusedAllDone ? "solid" : "outline"}
                  tone="neutral"
                  className="h-11 min-w-0 flex-1"
                  data-emphasis={focusedAllDone ? "next" : undefined}
                  onClick={goNext}
                  aria-label={nextLabel}
                  title={nextLabel}
                >
                  <span className="truncate">{nextLabel}</span>
                  <Icon name="chevron-right" size="md" aria-hidden />
                </Button>
              ) : null}
            </>
          )
        )}
      </SessionDock>
    </div>
  );
}
