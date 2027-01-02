/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { Fragment, useState } from "react";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import type {
  Workout,
  WorkoutGroup,
  WorkoutItem,
  WorkoutSet,
} from "@sergeant/fizruk-domain";
import {
  getRestCategory,
  REST_CATEGORY_LABELS,
} from "../../hooks/useRestSettings";
import type { RestTimerState } from "../../hooks/useFizrukRestSound";
import { formatSetSecondsBare } from "../../lib/measureFormat";
import { startRestTimerState } from "../../lib/restTimer";
import { VoiceMicButton } from "@shared/components/ui/VoiceMicButton";
import { parseWorkoutSetSpeech } from "@sergeant/shared";
import {
  barbellPlatesMode,
  weightStepKg,
  type WarmupStep,
} from "@sergeant/fizruk-domain";
import { matchLastSessionSet } from "../../lib/lastSessionMatch";
import {
  itemMeasure,
  isWarmupSet,
  itemUsesSetRows,
  measureCountsBy,
  programPlanForWorkoutItem,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import { findExerciseById } from "@sergeant/fizruk-domain/data";
import {
  filterNonEmptyStrengthSets,
  SetReference,
  WorkoutItemLastTimeHint,
  type LastByExerciseEntry,
} from "./WorkoutItemLastTimeHint";
import {
  computeNextSetSuggestion,
  WorkoutItemNextSetHint,
} from "./WorkoutItemNextSetHint";
import { WorkoutItemRecoveryChip } from "./WorkoutItemRecoveryChip";
import { planVoiceSets } from "./voiceSetPlan";
import { WorkoutItemRestPresets } from "./WorkoutItemRestPresets";
import { WorkoutItemCardioFields } from "./WorkoutItemCardioFields";
import {
  isSetDone,
  WorkoutSetColumnHeader,
  WorkoutSetRow,
} from "./WorkoutSetRow";
import { PlatesLine } from "./PlatesLine";
import { WarmupSheet } from "./WarmupSheet";
import { useBarbellSettings } from "../../hooks/useBarbellSettings";
import { planWarmupRows } from "../../lib/warmupRows";
import { MeasureChoice, MeasureSheet } from "./WorkoutItemTypeSwitcher";
import {
  seedLiveSet,
  setValuesFor,
  withDoneOnCountInput,
} from "../../lib/setDoneFlag";
import { messages } from "@shared/i18n/uk";

export type WorkoutItemCardProps = {
  it: WorkoutItem;
  activeWorkout: Workout;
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
  /**
   * Called after updateItem is invoked with the filtered sets array.
   * Receives the workout id, item id, and the snapshot of the sets array
   * BEFORE deletion so the parent can fire an undo toast that restores it.
   */
  onDeleteSet: (
    workoutId: string,
    itemId: string,
    snapshot: WorkoutSet[],
  ) => void;
  /**
   * Людина обрала тип вправи в перемикачі (зріз 5 спеки типу виміру):
   * памʼять типу, що їде між пристроями. Без пропа — лише це тренування.
   */
  onMeasureChosen?:
    ((exerciseId: string, measure: ExerciseMeasure) => void) | undefined;
  /**
   * Тренування вносять заднім числом (ретро-сесія з відкладеним кінцем,
   * `pendingRetroEnd`). Людина вже не в залі, тож відпочинок не має сенсу:
   * ✓ у рядках і пресет відпочинку сховані, а голос не стартує таймер.
   * Головна дія такого екрана — «+ Підхід» (фідбек власника 2026-11-19).
   */
  isRetro?: boolean | undefined;
  /**
   * Є наступна вправа: док сесії несе основну дію «Далі», тож «+ Підхід»
   * після зарахованих підходів лишається контурним (одна solid на екран).
   */
  hasNextExercise?: boolean | undefined;
  /** Аркуш дисків і розминки відкритий; стан тримає екран вправи (меню ⋯). */
  platesOpen?: boolean | undefined;
  onPlatesOpenChange?: ((open: boolean) => void) | undefined;
  /** Аркуш «Спосіб запису»; стан тримає екран вправи (меню ⋯). */
  measureOpen?: boolean | undefined;
  onMeasureClose?: (() => void) | undefined;
};

/**
 * Найближчий ВИКОНАНИЙ підхід того ж роду над рядком `idx`, або `null`.
 * Розминка робочому рядку не зразок: 65×2 перед 80 дало б ✓ на 80×2.
 */
function findDoneSetBefore(
  sets: WorkoutSet[],
  idx: number,
  item?: WorkoutItem,
): WorkoutSet | null {
  for (let i = Math.min(idx, sets.length) - 1; i >= 0; i -= 1) {
    const s = sets[i];
    if (s && isSetDone(s, item) && isWarmupSet(s) === isWarmupSet(sets[idx])) {
      return s;
    }
  }
  return null;
}

/**
 * Плейсхолдер порожнього рядка `idx`: «було» з тієї ж позиції минулої сесії,
 * а коли його немає, найближчий виконаний підхід вище в цій сесії. ✓ на
 * порожньому рядку приймає саме ці значення, тож «те саме, що минулий»
 * лишається одним тапом.
 *
 * AI-CONTEXT: logic-18 (OD-28, Фз-3). «+ Підхід» колись копіював значення в
 * сам рядок, а виконаність була похідна (`isSetDone` = reps > 0), тож
 * незроблений підхід одразу йшов у лічильник, обʼєм, рекорди й відновлення.
 * Фз-3 (в) дала рядку явний прапорець (`done`, спека
 * `fizruk-set-done-flag-and-set-type.md`): тепер «+ Підхід» у живій сесії
 * знову несе значення, але з `done: false` (`seedLiveSet`), і виконаним рядок
 * стає лише після ✓. Не копіюй значення в рядок БЕЗ `done: false`.
 */
export function placeholderSetFor(
  sets: WorkoutSet[],
  idx: number,
  lastSessionSets: WorkoutSet[],
  item?: WorkoutItem,
): WorkoutSet | null {
  const ghost =
    matchLastSessionSet(sets, idx, lastSessionSets) ??
    findDoneSetBefore(sets, idx, item);
  if (!ghost) return null;
  // Вага, що вже стоїть у рядку (план програми або власний ввід), лишається:
  // ✓ бере з «було» лише те, чого рядку бракує. Інакше старт програми сіяв
  // рядок із вагою плану (+крок прогресії), а ✓ повертав минулу вагу
  // (OD-28 Фз-4, П-9).
  const ownWeight = Number(sets[idx]?.weightKg);
  return Number.isFinite(ownWeight) && ownWeight > 0
    ? { ...ghost, weightKg: ownWeight }
    : ghost;
}

/**
 * Новий рядок «+ Підхід». У живій сесії — значення попереднього підходу з
 * `done: false` (дефолт П-Фз3-4 (Б), `seedLiveSet`). У ретро ✓ немає, тож прийняти
 * плейсхолдер одним тапом нічим: рядок одразу несе поля типу виміру з
 * останнього зарахованого підходу цієї вправи, а коли його ще немає, з
 * «було» тієї ж позиції минулої сесії, як у `main` (рішення власника
 * 2026-11-19). RPE не копіюється. Немає ні того, ні того — порожній рядок.
 */
export function seedSetForAdd(
  sets: WorkoutSet[],
  item: WorkoutItem,
  measure: ExerciseMeasure,
  isRetro: boolean,
  lastSessionSets: WorkoutSet[] = [],
): WorkoutSet {
  if (!isRetro) return seedLiveSet(sets, measure, lastSessionSets);
  const src =
    findDoneSetBefore(sets, sets.length, item) ??
    matchLastSessionSet(sets, sets.length, lastSessionSets) ??
    undefined;
  if (!src) return { weightKg: 0, reps: 0 };
  return setValuesFor(src, measure);
}

/**
 * Скільки секунд відпочивати після ✓ на цьому item-і. Поза групою — дефолт
 * вправи/групи мʼязів. У суперсеті/колі відпочинок іде ПІСЛЯ останньої
 * вправи кола (між колами), тож таймер стартує лише з останнього member-а;
 * решта учасників без відпочинку ведуть до наступної вправи. Раніше для
 * груп таймер не стартував узагалі, а спільна кнопка жила в контейнері
 * групи, якого в сесійному режимі немає.
 */
export function restSecAfterCheck(
  it: WorkoutItem,
  group: WorkoutGroup | null | undefined,
  defSec: number,
): number | null {
  if (!group) return defSec;
  const ids = group.itemIds || [];
  const last = ids[ids.length - 1];
  return last === it.id ? group.restSec || 60 : null;
}

/**
 * Чи стоять плитки типу виміру просто в картці: лише у власної вправи без
 * історії. Вправа каталогу чи з історією відкриває їх із меню ⋯.
 */
export function showsMeasureTiles(
  it: Pick<WorkoutItem, "exerciseId">,
  lastByExerciseId: Record<string, unknown>,
): boolean {
  const id = it.exerciseId;
  return !id || (!findExerciseById(id) && !lastByExerciseId[id]);
}

/**
 * Editable body of one exercise inside the session exercise screen
 * (`SessionExerciseFocus` owns the header: photo, name, progress, ⋯).
 *
 * Hosts the labeled recovery chip, the compact type switcher (own exercise
 * without history, and only while no set is logged yet), the "next set" hint, the 4-column set rows, "+ Підхід", voice
 * entry and the rest-timer preset. Pure presentational: every mutation
 * flows through a prop.
 */
export function WorkoutItemCard({
  it,
  activeWorkout,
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
  onMeasureChosen,
  isRetro = false,
  hasNextExercise = false,
  platesOpen = false,
  onPlatesOpenChange,
  measureOpen = false,
  onMeasureClose,
}: WorkoutItemCardProps) {
  const sr = messages.fizruk.setRow;
  // Помилка голосу — ЛОКАЛЬНИЙ стан, свідомо не `useToast`. Той хук
  // кидає поза `ToastProvider`, а картка рендериться і в деревах без
  // нього (саме на цьому падали наявні тести) — тобто замість
  // повідомлення людина отримала б білий екран. Той самий висновок уже
  // записаний у `SilpoReceiptSection.tsx`.
  const [voiceErr, setVoiceErr] = useState<string | null>(null);
  const last = it.exerciseId
    ? (lastByExerciseId[it.exerciseId] as LastByExerciseEntry | undefined)
    : undefined;
  const usesRows = itemUsesSetRows(it);
  const measure = itemMeasure(it);
  const countsBy = measureCountsBy(measure);
  // Per-row "було" ghosts: same-position sets from the last session of the
  // SAME measure, filtered with the domain's completion rule. Index N of
  // this array suggests values for row N of the current sets list.
  const lastFilteredSets =
    last && itemUsesSetRows(last) && itemMeasure(last) === measure
      ? filterNonEmptyStrengthSets(last.sets, last)
      : [];
  const [byDay, setByDay] = useState(false);
  const match = last?._sameDay;
  const matchingSets =
    match && itemUsesSetRows(match) && itemMeasure(match) === measure
      ? filterNonEmptyStrengthSets(match.sets, match)
      : [];
  const switchable =
    !!matchingSets.length && match?._startedAt !== last?._startedAt;
  const selected = byDay && switchable;
  const referenceSets = selected ? matchingSets : lastFilteredSets;
  // Без «було» поле секунд показує діапазон плану програми (спека типу
  // виміру): лише підказка, ✓ її не підставляє.
  const plan =
    countsBy === "time"
      ? programPlanForWorkoutItem(
          activeWorkout.programRef,
          it.exerciseId ? findExerciseById(it.exerciseId) : null,
          measure,
        )
      : null;
  const timePlaceholder =
    plan?.kind === "time"
      ? plan.secMin === plan.secMax
        ? formatSetSecondsBare(plan.secMin)
        : `${formatSetSecondsBare(plan.secMin)}–${formatSetSecondsBare(plan.secMax)}`
      : undefined;

  const defSec = it.exerciseId
    ? (getDefaultForExercise?.(it.exerciseId, it.primaryGroup) ??
      getDefaultForGroup(it.primaryGroup))
    : getDefaultForGroup(it.primaryGroup);
  const cat = getRestCategory(it.primaryGroup);
  const catLabel = REST_CATEGORY_LABELS[cat] || "";
  const quickOptions = [60, 90, 120, 180].filter((s) => s !== defSec);

  // WorkoutSet has no stable id in `@sergeant/fizruk-domain` (it's just
  // `{weightKg, reps}`) — adding one is a domain-type change out of
  // scope for this component. `key={idx}` therefore let React reuse the
  // wrong DOM node after a mid-list delete: the row that had focus kept
  // its node, but that node's data silently jumped to the neighbouring
  // set. We keep a session-local id per set in state instead (NOT a
  // ref — `react-hooks/refs` forbids reading `ref.current` during
  // render, and this array is read every render to build `key`s):
  // appended when the list grows, spliced out at the exact index the
  // per-row delete handler removes. Every `sets`-length mutation site
  // below updates this array in lockstep. `setKeys[idx]` falls back to a
  // positional key if it ever drifts (e.g. a type-switch from
  // `ExerciseDetailSheet`, which can't reach `setSetIds`).
  const [setIds, setSetIds] = useState<string[]>(() =>
    (it.sets || []).map(() => crypto.randomUUID()),
  );
  const sets = it.sets || [];
  const setKeys = sets.map((_s, idx) => setIds[idx] ?? `set-fallback-${idx}`);
  const currentIdx = sets.findIndex((s) => !isSetDone(s, it));
  const anyDone = sets.some((s) => isSetDone(s, it));
  const restSec = restSecAfterCheck(it, group, defSec);
  // Той самий крок, що й у підказці наступного підходу (`suggestNextSet`).
  const nextSetHint =
    usesRows && countsBy === "reps" && !isReadOnly
      ? computeNextSetSuggestion({
          last,
          exerciseId: it.exerciseId,
          readiness: activeWorkout.wellbeing ?? null,
          programRef: activeWorkout.programRef ?? null,
        })
      : null;
  const stepHint = nextSetHint
    ? { weightKg: nextSetHint.weightKg, reps: nextSetHint.reps }
    : null;
  const stepKg = weightStepKg(
    it.exerciseId ? findExerciseById(it.exerciseId) : null,
  );

  const barbell = useBarbellSettings();
  // Диски потрібні біля штанги: у ретро й завершеному тренуванні їх немає.
  const platesMode =
    measure === "weight_reps" && !isReadOnly && !isRetro
      ? barbellPlatesMode(
          it.exerciseId ? findExerciseById(it.exerciseId) : null,
        )
      : null;
  const rowWeightKg = (idx: number) =>
    Number(
      (placeholderSetFor(sets, idx, referenceSets, it) ?? sets[idx])?.weightKg,
    ) || 0;
  const firstWorkingIdx = sets.findIndex((s) => !isWarmupSet(s));
  const workingKg = rowWeightKg(
    firstWorkingIdx === -1 ? sets.length : firstWorkingIdx,
  );
  const canOfferWarmup =
    !sets.some((s) => isWarmupSet(s) || isSetDone(s, it)) && workingKg > 0;

  const applyWarmup = (steps: WarmupStep[]) => {
    const planned = planWarmupRows(it.sets || [], steps, it);
    setSetIds((prev) =>
      planned.origin.map(
        (from) =>
          (from === null ? undefined : prev[from]) ?? crypto.randomUUID(),
      ),
    );
    updateItem(activeWorkout.id, it.id, { sets: planned.sets });
  };

  const startRest = () => {
    if (activeWorkout.endedAt || isRetro || restSec == null) return;
    setRestTimer(startRestTimerState(restSec));
  };
  // Незаповненого рядка не лишилось — наступний крок «+ Підхід», і кнопка
  // це каже заливкою. Інакше після ✓ останнього рядка (а в ретро — після
  // введених повторів) екран не підказував, куди далі.
  const addSetIsNext =
    currentIdx === -1 && !(hasNextExercise && sets.length > 0);

  // Тип вирішується до першого підходу: після зарахованого перемикач
  // зникає (журнал канону 2026-09-11, спека типу виміру).
  const canSwitchType = !isReadOnly && !(usesRows && anyDone);
  const changeMeasure = (patch: Partial<WorkoutItem>, m: ExerciseMeasure) => {
    // Тримаємо stable-key bookkeeping у локстепі з рядками патча.
    setSetIds((patch.sets || []).map(() => crypto.randomUUID()));
    updateItem(activeWorkout.id, it.id, patch);
    if (it.exerciseId) onMeasureChosen?.(it.exerciseId, m);
  };

  const updateSet = (idx: number, patch: Partial<WorkoutSet>) => {
    const next = [...(it.sets || [])];
    const current = next[idx];
    if (!current) return;
    // У ретро ✓ немає: рядок `done: false` (план) зараховує введена
    // лічильна величина (`withDoneOnCountInput`).
    const p = isRetro ? withDoneOnCountInput(current, patch, measure) : patch;
    next[idx] = { ...current, ...p };
    updateItem(activeWorkout.id, it.id, { sets: next });
  };

  return (
    <div>
      <WorkoutItemRecoveryChip
        it={it}
        recBy={recBy}
        injurySites={injurySites}
      />
      {usesRows && (
        <SetReference
          source={selected ? match : lastFilteredSets.length ? last : undefined}
          canSwitch={switchable}
          missing={!!activeWorkout.programRef && !matchingSets.length}
          selected={selected}
          toggle={() => setByDay(!selected)}
        />
      )}
      {!usesRows && <WorkoutItemLastTimeHint last={last} />}

      {canSwitchType && showsMeasureTiles(it, lastByExerciseId) && (
        <div className="mt-2">
          <MeasureChoice
            ariaLabel={`${messages.fizruk.typeSwitcher.ariaLabel}: ${it.nameUk}`}
            item={it}
            onChange={changeMeasure}
          />
        </div>
      )}
      {canSwitchType && measureOpen && (
        <MeasureSheet
          item={it}
          onChange={changeMeasure}
          onClose={() => onMeasureClose?.()}
        />
      )}

      {usesRows && countsBy === "reps" && (
        <WorkoutItemNextSetHint
          last={last}
          exerciseId={it.exerciseId}
          isReadOnly={isReadOnly}
          readiness={activeWorkout.wellbeing ?? null}
          programRef={activeWorkout.programRef ?? null}
          onApply={(weightKg, reps, variant) => {
            // Вибір записуємо ЗАВЖДИ, навіть коли він плановий: інакше
            // історія не відрізнить «взяв за планом» від «нічого не обирав».
            // Йде одним `updateItem` разом із підходами — два виклики поспіль
            // на той самий item дали б зайвий запис у дуал-райт. Підказка
            // заповнює перший порожній рядок, а якщо всі вже заповнені —
            // додає новий підхід. Наявні значення не чіпаємо. Розминковий
            // рядок минаємо: підказка про робочу вагу.
            const currentSets = it.sets || [];
            const emptyIdx = currentSets.findIndex(
              (s) => !isSetDone(s, it) && !isWarmupSet(s),
            );
            if (emptyIdx === -1) {
              setSetIds((prev) => [...prev, crypto.randomUUID()]);
              updateItem(activeWorkout.id, it.id, {
                chosenVariant: variant,
                sets: [...currentSets, { weightKg, reps }],
              });
              return;
            }
            const next = [...currentSets];
            next[emptyIdx] = { ...next[emptyIdx], weightKg, reps };
            updateItem(activeWorkout.id, it.id, {
              chosenVariant: variant,
              sets: next,
            });
          }}
        />
      )}

      {usesRows && (
        <div className="mt-2 space-y-1">
          {sets.length > 0 && (
            <WorkoutSetColumnHeader measure={measure} showCheck={!isRetro} />
          )}
          {sets.map((s, idx) => (
            <Fragment key={setKeys[idx]}>
              <WorkoutSetRow
                index={idx}
                set={s}
                ghost={placeholderSetFor(sets, idx, referenceSets, it)}
                measure={measure}
                item={it}
                timePlaceholder={timePlaceholder}
                isReadOnly={isReadOnly}
                isCurrent={idx === currentIdx}
                showCheck={!isRetro}
                onChangeWeight={(weightKg) => updateSet(idx, { weightKg })}
                onChangeReps={(reps) => updateSet(idx, { reps })}
                onChangeDuration={(durationSec) =>
                  updateSet(idx, { durationSec })
                }
                onChangeDistance={(distanceM) => updateSet(idx, { distanceM })}
                rpe={typeof s["rpe"] === "number" ? (s["rpe"] as number) : null}
                onChangeRpe={(rpe) => updateSet(idx, { rpe })}
                onApplyGhost={() => {
                  const ghost = placeholderSetFor(
                    it.sets || [],
                    idx,
                    referenceSets,
                    it,
                  );
                  if (!ghost) return;
                  // «Повторити» приходить лише з ✓, тож рядок одразу зроблений.
                  updateSet(idx, {
                    done: true,
                    weightKg: ghost.weightKg ?? 0,
                    reps: ghost.reps ?? 0,
                    ...(ghost.durationSec != null
                      ? { durationSec: ghost.durationSec }
                      : {}),
                    ...(ghost.distanceM != null
                      ? { distanceM: ghost.distanceM }
                      : {}),
                  });
                }}
                // Explicit start: the rest timer fires from the ✓ tap, never
                // from the reps `onChange` transition — that heuristic is what
                // produced stray 0×0 sets (redesign 2026-08, item 2).
                onCheckTap={startRest}
                onSetDone={
                  isRetro ? undefined : (done) => updateSet(idx, { done })
                }
                onChangeSetType={(setType) => updateSet(idx, { setType })}
                weightStepKg={stepKg}
                onChangeValues={(patch) => updateSet(idx, patch)}
                stepHint={stepHint}
              />
              {platesMode === "auto" &&
                idx === currentIdx &&
                rowWeightKg(idx) > 0 && (
                  <PlatesLine
                    weightKg={rowWeightKg(idx)}
                    barKg={barbell.barKg}
                    plates={barbell.plates}
                    onOpenWarmup={
                      canOfferWarmup ? () => onPlatesOpenChange?.(true) : null
                    }
                  />
                )}
            </Fragment>
          ))}
          {/* Видалення останнього підходу — тиха дія під рядками, а не
              кошик у рядку (рішення founder-а 2026-11-18): 44 px кошика
              віддано полям. Відкат той самий: знімок до видалення йде в
              `onDeleteSet`, що показує тост із поверненням. */}
          {!isReadOnly && sets.length > 0 && (
            <Button
              variant="text"
              className="-ml-2"
              aria-label={`${sr.deleteLast.replace("{n}", String(sets.length))}: ${it.nameUk}`}
              onClick={() => {
                const currentSets = it.sets || [];
                const idx = currentSets.length - 1;
                if (idx < 0) return;
                const snapshot = [...currentSets];
                const next = currentSets.slice(0, idx);
                setSetIds((prev) => prev.filter((_id, i) => i !== idx));
                updateItem(activeWorkout.id, it.id, { sets: next });
                onDeleteSet(activeWorkout.id, it.id, snapshot);
              }}
            >
              <Icon name="trash" size="md" aria-hidden />
              {sr.deleteLast.replace("{n}", String(sets.length))}
            </Button>
          )}
          {!isReadOnly && (
            <div className="flex gap-2 pt-1">
              <Button
                variant={addSetIsNext ? "solid" : "outline"}
                tone="neutral"
                className="flex-1 h-11 min-h-[44px]"
                type="button"
                data-emphasis={addSetIsNext ? "next" : undefined}
                onClick={() => {
                  const currentSets = it.sets || [];
                  // Жива сесія: порожній рядок, виконаним стає після ✓.
                  // Ретро: копія останнього підходу (`seedSetForAdd`).
                  setSetIds((prev) => [...prev, crypto.randomUUID()]);
                  updateItem(activeWorkout.id, it.id, {
                    sets: [
                      ...currentSets,
                      seedSetForAdd(
                        currentSets,
                        it,
                        measure,
                        isRetro,
                        lastFilteredSets,
                      ),
                    ],
                  });
                }}
              >
                + Підхід
              </Button>
              {countsBy === "reps" && (
                <VoiceMicButton
                  module="fizruk"
                  size="md"
                  label="Голосовий ввід підходу"
                  // Domain prompt steers Whisper toward the canonical
                  // weight/reps shape ("80 кг 8 разів").
                  promptHint="Вправа з вагою та повтореннями: жим штанги 80 кг 8 разів, присідання 100 кг 5 повторень."
                  // AI-DANGER: voice (Whisper) set-commit path. The all-null
                  // guard, the optimistic `updateItem` append, and the auto
                  // rest-timer start are tightly coupled. Removing the guard
                  // injects 0×0 sets that the cloud-sync queue silently
                  // persists. Voice entry keeps its auto-start on purpose —
                  // the spoken set is already a complete, explicit action.
                  onError={setVoiceErr}
                  onResult={(transcript) => {
                    const parsed = parseWorkoutSetSpeech(transcript);
                    // Без повторів (> 0) фраза не є підходом: «80 кг» чи
                    // «три підходи» давали зарахований 80×0 / 0×0 і
                    // стартували відпочинок. Мовчазний `return` теж коштував
                    // дорожче, ніж виглядав, тож відмова завжди показує
                    // помилку.
                    const plan = parsed
                      ? planVoiceSets(parsed, it.sets || [], isRetro)
                      : null;
                    if (!plan?.ok) {
                      setVoiceErr(messages.fizruk.voiceSet.notParsed);
                      return;
                    }
                    setVoiceErr(null);
                    if (plan.appended > 0) {
                      setSetIds((prev) => [
                        ...prev,
                        ...Array.from({ length: plan.appended }, () =>
                          crypto.randomUUID(),
                        ),
                      ]);
                    }
                    updateItem(activeWorkout.id, it.id, { sets: plan.sets });
                    startRest();
                  }}
                />
              )}
              {!activeWorkout.endedAt && !isRetro && (
                // У групі кнопка несе СПІЛЬНИЙ час кола і без меню
                // пресетів: там пресет міняв би типовий час однієї
                // вправи, а відпочинок належить групі. Раніше для
                // згрупованих вправ кнопки не було взагалі — спільна
                // жила в контейнері групи, якого в сесійному режимі
                // немає (браузерний прохід 2026-09-11).
                <WorkoutItemRestPresets
                  catLabel={catLabel}
                  defSec={group ? group.restSec || 60 : defSec}
                  quickOptions={group ? [] : quickOptions}
                  exerciseId={it.exerciseId}
                  setRestTimer={setRestTimer}
                  {...(group ? {} : { setDefaultForExercise })}
                />
              )}
            </div>
          )}
          {voiceErr && (
            // `role="alert"` — повідомлення зʼявляється у відповідь на дію
            // людини, і без ролі скрінрідер про нього не дізнається.
            <p role="alert" className="pt-1 text-style-caption text-danger">
              {voiceErr}
            </p>
          )}
        </div>
      )}

      {!usesRows && (
        <WorkoutItemCardioFields
          it={it}
          activeWorkout={activeWorkout}
          isReadOnly={isReadOnly}
          updateItem={updateItem}
        />
      )}
      {platesMode && platesOpen && (
        <WarmupSheet
          it={it}
          workingKg={workingKg}
          settings={barbell}
          onClose={() => onPlatesOpenChange?.(false)}
          onApply={applyWarmup}
        />
      )}
    </div>
  );
}
