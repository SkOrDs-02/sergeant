/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { useRef, useState } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { cn } from "@shared/lib/ui/cn";
import { clampNumericInput } from "@shared/lib/format/numberInput";
import { useDecimalDraft } from "@shared/hooks/useDecimalDraft";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import {
  isSetCompleted,
  measureCountsBy,
  measureFields,
  type ExerciseMeasure,
  type SetCompletionItemContext,
} from "@sergeant/fizruk-domain/domain";
import { messages } from "@shared/i18n/uk";
import { MAX_REPS, MAX_WEIGHT_KG } from "../../lib/numericBounds";
import { fmtLoose } from "../../lib/numberFmt";
import { formatSetValues } from "../../lib/measureFormat";
import {
  SET_INPUT_CLASS,
  SetMeasureField,
  type SetMeasureKind,
} from "./SetMeasureFields";
import { SetSteppers } from "./SetSteppers";
import { stepBase, stepPatch, type StepValues } from "../../lib/setStepBase";
import { RPE_CELL_CLASS, WorkoutSetRpeMenu } from "./WorkoutSetRpeMenu";
import { isWorkoutSetType, type WorkoutSetType } from "@sergeant/shared";
import {
  SET_NUMBER_CELL_CLASS,
  setNumberLabel,
  setTypeName,
  WorkoutSetTypeMenu,
} from "./WorkoutSetTypeMenu";

export interface WorkoutSetRowProps {
  /** 0-based position inside `it.sets`. */
  index: number;
  set: WorkoutSet;
  /** Same-position set from the previous session for this exercise
   * (already filtered to non-empty by the caller), or `null` when
   * there is nothing to suggest at this row. */
  ghost: WorkoutSet | null;
  isReadOnly: boolean;
  /**
   * Перший незроблений рядок картки — «поточний підхід». Один похідний
   * прапорець замість нового стану в домені: підсвітка й жирний номер.
   */
  isCurrent: boolean;
  onChangeWeight: (weightKg: number) => void;
  onChangeReps: (reps: number) => void;
  /**
   * Тип виміру вправи (спека `fizruk-exercise-measure-type.md`): які поля
   * має рядок. Без пропа — вага × повтори, як до фічі.
   */
  measure?: ExerciseMeasure | undefined;
  /** Item для правила зарахованості (`isSetCompleted`). */
  item?: SetCompletionItemContext | undefined;
  onChangeDuration?: ((durationSec: number) => void) | undefined;
  onChangeDistance?: ((distanceM: number) => void) | undefined;
  /**
   * Плейсхолдер секунд без «було» — діапазон плану програми («20–40»). Лише
   * підказка: ✓ на такому рядку ставить фокус у поле, а не підставляє число.
   */
  timePlaceholder?: string | undefined;
  /**
   * Borg 1..10 effort rating for this set — `null` means "not filled
   * in" (never `0`, see `WorkoutSetRpeMenu`). Optional prop so callers
   * that don't wire RPE yet (tests, older call-sites) keep compiling.
   */
  rpe?: number | null | undefined;
  onChangeRpe?: ((rpe: number | null) => void) | undefined;
  /** Fill both fields from `ghost` — no-op if `ghost` is null. */
  onApplyGhost: () => void;
  /** Tap on the ✓ control once the row is "done" (see {@link isSetDone});
   * the caller decides whether this also starts the rest timer. */
  onCheckTap: () => void;
  /**
   * Чи показувати ✓. Запис тренування заднім числом (ретро-сесія з
   * відкладеним кінцем) ✓ не має: там нема чого «завершувати» й нема
   * відпочинку, а тап по ✓ запускав таймер посеред вечора, коли людина
   * вже давно не в залі (фідбек власника 2026-11-19). Підхід із лічильною
   * величиною і так зарахований (`isSetDone`), а наступний додає «+ Підхід».
   */
  showCheck?: boolean | undefined;
  /**
   * Явний прапорець «виконано» (спека `fizruk-set-done-flag-and-set-type.md`).
   * З пропом ✓ ставить `true` і стартує відпочинок (рядок зі значеннями
   * без позначки: план, «+ Підхід», вписані повтори), а на рядку з явним
   * `done: true` знімає позначку (`false`). Без пропа — як до фічі: ✓ на
   * зробленому лише стартує відпочинок.
   */
  onSetDone?: ((done: boolean) => void) | undefined;
  /**
   * Тип підходу (дефолт П-Фз3-6 (А) від 2026-11-19): з пропом номер стає
   * тригером панелі типу. Без пропа номер лише показує літеру типу.
   */
  onChangeSetType?: ((t: WorkoutSetType | null) => void) | undefined;
  /**
   * Крок ваги вправи (`weightStepKg`). З пропом активний рядок силової
   * вправи (кг × повт) у живій сесії показує панель кроків `SetSteppers`.
   */
  weightStepKg?: number | undefined;
  /** Атомарний запис кількох полів: два виклики поспіль перетерли б один одного. */
  onChangeValues?:
    | ((patch: { weightKg?: number; reps?: number; done?: boolean }) => void)
    | undefined;
  /** Підказка наступного підходу: база кроку порожнього рядка (замість «було»). */
  stepHint?: StepValues | null | undefined;
}

/**
 * A set row is "done" once REPS are logged (>0). Weight may legitimately
 * stay 0: підтягування, віджимання, прес — вправи з власною вагою, і
 * каталог має для них окремий фільтр обладнання «Власна вага». Вимога
 * `weightKg > 0` зробила б ✓ мертвою для цілого класу вправ, тобто
 * зламала б і старт таймера для них.
 *
 * З 2026-11-19 підхід несе й явний прапорець `done` (спека
 * `fizruk-set-done-flag-and-set-type.md`): `false` прибирає рядок зі
 * значеннями з підрахунку, відсутній — правило вище. Обидва читання живуть
 * у доменному `isSetCompleted`.
 */
export function isSetDone(
  s: WorkoutSet | null | undefined,
  item?: SetCompletionItemContext | null,
): boolean {
  // Єдине визначення модуля (`isSetCompleted`, домен): той самий предикат
  // читають `computeWorkoutSetCount`, відновлення і `isFullWorkout`. Без
  // `item` — правило повторень (силова вправа без явного типу).
  return isSetCompleted(s, item);
}

// Колонка RPE має ширину `RPE_CELL_CLASS` (`w-[44px]` на обох типах
// вказівника: порожня клітинка несе підпис «RPE», фідбек власника
// 2026-11-19), і шапка бере той самий клас, тож сітка не пливе.
// Кошика в рядку більше немає (рішення founder-а 2026-11-18): «Видалити
// підхід» стоїть дією під рядками (`WorkoutItemCard`), а його 44 px +
// проміжок віддано полям.

const INPUT_CLASS = SET_INPUT_CLASS;

type FieldKey = "weight" | "reps" | "distance" | "time";

/** Поля рядка в порядку колонок: кг, повт, м, с. */
export function rowFields(measure: ExerciseMeasure): FieldKey[] {
  const f = measureFields(measure);
  return (["weight", "reps", "distance", "time"] as const).filter((k) => f[k]);
}

/**
 * One editable set row inside the exercise card: `№ · поле · поле · ✓`
 * Поля — за типом виміру вправи:
 * кг і повт, лише повт, кг і с, с, кг і м, м і с (`rowFields`).
 *
 * Редизайн 2026-09 (спека `fizruk-active-session.md`, рішення 5) — чотири
 * колонки замість шести. «Було» з минулого разу більше не окрема колонка
 * на 48 px, а плейсхолдер у самих полях: сіре «80» у полі ваги і «8» у
 * полі повторень. Тап по ✓ на такому порожньому рядку = «повторив, як
 * минулого разу»: підставляє значення й одразу стартує відпочинок.
 * ✓ ніколи не виглядає вимкненим — до заповнення це контур в акценті
 * модуля, а тап без лічильної величини і без підказки ставить фокус у
 * поле, щоб людина бачила, чого бракує.
 */
export function WorkoutSetRow({
  index,
  set,
  ghost,
  isReadOnly,
  isCurrent,
  onChangeWeight,
  onChangeReps,
  measure = "weight_reps",
  item,
  onChangeDuration,
  onChangeDistance,
  timePlaceholder,
  rpe,
  onChangeRpe,
  onApplyGhost,
  onCheckTap,
  showCheck = true,
  onSetDone,
  onChangeSetType,
  weightStepKg,
  onChangeValues,
  stepHint,
}: WorkoutSetRowProps) {
  const sr = messages.fizruk.setRow;
  const ss = messages.fizruk.session;
  const mr = messages.fizruk.measureRow;
  const sd = messages.fizruk.setDone;
  const done = isSetDone(set, item ?? { measure });
  const setType: WorkoutSetType | null = isWorkoutSetType(set.setType)
    ? set.setType
    : null;
  const setNumber = index + 1;
  const ghostSet = ghost && !done && !isReadOnly ? ghost : null;
  const countRef = useRef<HTMLInputElement>(null);
  const [overflow, setOverflow] = useState<{
    kind: SetMeasureKind;
    text: string;
  } | null>(null);
  const fields = rowFields(measure);
  const countBy = measureCountsBy(measure);
  // Вага — єдине десяткове поле рядка (повторення цілі), тож кома потрібна
  // саме тут: «82,5» під `type="number"` доїжджало сюди порожнім рядком і
  // клемп мовчки писав 0. Порожнє поле лишається нулем — 0 кг це валідна
  // вправа з власною вагою, а не «не вказано» (див. `isSetDone`).
  const weightDraft = useDecimalDraft(
    set.weightKg || "",
    MAX_WEIGHT_KG,
    (value) => onChangeWeight(value ?? 0),
    // Кома для uk: скопований «+ Підхід» рядок не мусить показувати «80.5»
    // поруч із введеним «80,5». Парсинг приймає обидва роздільники.
    { decimalComma: true },
  );

  // Панель кроків: лише активний незарахований рядок у живій сесії (✓ є
  // лише там). Для вправ «лише повтори» (власна вага) — лише кроки повторів.
  const hasWeight = fields.includes("weight");
  const showSteppers =
    weightStepKg !== undefined &&
    isCurrent &&
    !isReadOnly &&
    !done &&
    showCheck &&
    countBy === "reps" &&
    Boolean(onChangeValues);
  const base = stepBase(set, stepHint, ghostSet);
  const stepWeight = (weightKg: number) =>
    onChangeValues?.(stepPatch("weightKg", weightKg, base, hasWeight));
  const stepReps = (reps: number) =>
    onChangeValues?.(stepPatch("reps", reps, base, hasWeight));

  const ghostLabel = ghostSet ? formatSetValues(ghostSet, measure) : null;
  // Рядок уже має лічильну величину, але позначений незробленим (план
  // програми, «+ Підхід» у живій сесії): ✓ зараховує його як є.
  const filledNotDone =
    !done &&
    set.done === false &&
    isSetCompleted({ ...set, done: null }, item ?? { measure });
  const fillAria =
    countBy === "time"
      ? mr.fillSecAria
      : countBy === "distance"
        ? mr.fillKmAria
        : ss.fillRepsAria;
  // Знімається лише ЯВНА позначка: рядок, зарахований за значеннями без
  // прапорця (людина вписала повтори й тапає ✓), як і раніше підтверджує
  // підхід і стартує відпочинок, а не гасне.
  const explicitlyDone = done && set.done === true && Boolean(onSetDone);
  const checkAria = done
    ? `${sr.numberAriaPrefix} ${setNumber}: ${explicitlyDone ? sd.doneAria : sr.doneAriaLabel}`
    : filledNotDone && onSetDone
      ? `${sr.numberAriaPrefix} ${setNumber}: ${sd.markDoneAria.replace("{values}", formatSetValues(set, measure))}`
      : ghostLabel
        ? `${sr.numberAriaPrefix} ${setNumber}: ${ss.repeatGhostAria} ${ghostLabel} ${ss.repeatGhostAriaSuffix}`
        : `${sr.numberAriaPrefix} ${setNumber}: ${sr.notDoneAriaLabel}, ${fillAria}`;

  const handleCheck = () => {
    if (isReadOnly) return;
    if (explicitlyDone) {
      onSetDone?.(false);
      return;
    }
    if (done) {
      onSetDone?.(true);
      onCheckTap();
      return;
    }
    if (filledNotDone && onSetDone) {
      onSetDone(true);
      onCheckTap();
      return;
    }
    if (ghostSet) {
      onApplyGhost();
      onCheckTap();
      return;
    }
    countRef.current?.focus();
  };

  const repsInput = () => (
    <div key="reps" className="min-w-0 flex-1">
      <Input
        ref={countBy === "reps" ? countRef : undefined}
        size="sm"
        className={INPUT_CLASS}
        type="number"
        inputMode="numeric"
        placeholder={
          ghostSet && ghostSet.reps != null ? String(ghostSet.reps) : ""
        }
        min={0}
        max={MAX_REPS}
        step={1}
        aria-label={sr.repsAriaLabel}
        value={Number(set.reps) || ""}
        readOnly={isReadOnly}
        onFocus={(e) => e.target.select()}
        onChange={(e) =>
          onChangeReps(clampNumericInput(e.target.value, MAX_REPS))
        }
      />
    </div>
  );

  const measureField = (kind: SetMeasureKind) => (
    <SetMeasureField
      key={kind}
      kind={kind}
      withDistance={fields.includes("distance")}
      set={set}
      ghostSet={ghostSet}
      isReadOnly={isReadOnly}
      timePlaceholder={timePlaceholder}
      inputRef={countBy === kind ? countRef : undefined}
      errorId={
        overflow?.kind === kind ? `set-${setNumber}-${kind}-error` : undefined
      }
      onChangeDuration={onChangeDuration}
      onChangeDistance={onChangeDistance}
      onOverflow={(k, text) =>
        setOverflow((cur) =>
          text ? { kind: k, text } : cur?.kind === k ? null : cur,
        )
      }
    />
  );

  const overflowText = overflow?.text ?? null;

  return (
    <div>
      {/* `flex-wrap`: панель RPE (`WorkoutSetRpeMenu`) — `basis-full order-last`
          дитина цього ж контейнера і переноситься на власну лінію під полями.
          Поля мають `flex-1` (базис 0), тож самі по собі рядок не переносять. */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 rounded-lg px-1 py-1 -mx-1 transition-colors",
          isCurrent && !isReadOnly && "bg-panelHi",
        )}
        data-current={isCurrent && !isReadOnly ? "true" : undefined}
        data-set-row
      >
        {onChangeSetType && !isReadOnly ? (
          <WorkoutSetTypeMenu
            setNumber={setNumber}
            value={setType}
            isCurrent={isCurrent}
            onChange={onChangeSetType}
          />
        ) : (
          <span
            className={cn(
              SET_NUMBER_CELL_CLASS,
              "text-center text-style-label tabular-nums",
              setType === "warmup"
                ? "text-muted"
                : isCurrent && !isReadOnly
                  ? "font-bold text-text"
                  : "text-subtle",
            )}
            data-set-type={setType ?? undefined}
          >
            <span aria-hidden>{setNumberLabel(setType, setNumber)}</span>
            {setType ? (
              <span className="sr-only">{setTypeName(setType)}</span>
            ) : null}
          </span>
        )}
        {fields.map((k) =>
          k === "weight" ? (
            <div key={k} className="min-w-0 flex-1">
              <Input
                size="sm"
                className={INPUT_CLASS}
                type="text"
                inputMode="decimal"
                // Плейсхолдер несе ТІЛЬКИ значення з минулого разу. Підпис
                // колонки вже стоїть рядком вище (`WorkoutSetColumnHeader`).
                placeholder={ghostSet ? fmtLoose(ghostSet.weightKg ?? 0) : ""}
                aria-label={sr.weightAriaLabel}
                value={weightDraft.value}
                readOnly={isReadOnly}
                onFocus={(e) => e.target.select()}
                onChange={weightDraft.onChange}
              />
            </div>
          ) : k === "reps" ? (
            repsInput()
          ) : (
            measureField(k)
          ),
        )}
        {onChangeRpe && (
          <WorkoutSetRpeMenu
            setNumber={setNumber}
            value={rpe}
            disabled={isReadOnly}
            onChange={onChangeRpe}
          />
        )}
        {showCheck ? (
          <button
            type="button"
            disabled={isReadOnly}
            aria-label={checkAria}
            // Стан для скрінрідера від того самого предиката, що й заливка.
            aria-pressed={onSetDone ? done : undefined}
            data-set-slot="check"
            className={cn(
              "flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
              "disabled:cursor-not-allowed",
              done
                ? // Зроблений рядок читається з першого погляду: заливка
                  // основного темного кольору (як у відміченого чекбокса
                  // розминки), а не ледь помітний `bg-panelHi` проти `bg-panel`.
                  "border-text bg-text text-bg hover:opacity-90"
                : ghostSet
                  ? "border-control bg-panel text-text hover:bg-panelHi"
                  : // Межа контролу без `opacity`: прозорість усієї кнопки
                    // з'їдала край до 1.1:1 у темній. «Порожність» ✓ несе
                    // приглушена іконка, а не вимкнений вигляд.
                    "border-control bg-panel text-muted hover:text-text",
            )}
            onClick={handleCheck}
          >
            <Icon name="check" size={18} aria-hidden />
          </button>
        ) : null}
      </div>
      {showSteppers && weightStepKg !== undefined ? (
        <SetSteppers
          setNumber={setNumber}
          weightKg={base.weightKg}
          reps={base.reps}
          showWeight={hasWeight}
          stepKg={weightStepKg}
          onStepWeight={stepWeight}
          onStepReps={stepReps}
        />
      ) : null}
      {overflowText && (
        <p
          id={`set-${setNumber}-${overflow?.kind}-error`}
          role="alert"
          className="pl-8 pt-0.5 text-style-caption text-danger"
        >
          {overflowText}
        </p>
      )}
    </div>
  );
}

/**
 * Column captions rendered once above the first row of a set list.
 * Слоти праворуч мусять дзеркалити рядок (`WorkoutSetRow`) класами, а не
 * числами: інакше підписи полів роз'їжджаються з полями під ними.
 */
export function WorkoutSetColumnHeader({
  measure = "weight_reps",
  showRpe = true,
  showCheck = true,
}: {
  measure?: ExerciseMeasure | undefined;
  showRpe?: boolean | undefined;
  showCheck?: boolean | undefined;
}) {
  const ss = messages.fizruk.session;
  const mr = messages.fizruk.measureRow;
  const fields = rowFields(measure);
  const caption = (k: FieldKey) =>
    k === "weight"
      ? ss.columnKg
      : k === "reps"
        ? ss.columnReps
        : k === "time"
          ? fields.includes("distance")
            ? mr.columnClock
            : mr.columnSec
          : mr.columnKm;
  return (
    <div
      className="flex items-center gap-2 px-1 -mx-1"
      aria-hidden
      data-set-header
    >
      <span className={SET_NUMBER_CELL_CLASS} />
      {fields.map((k) => (
        // `min-w-0 flex-1 text-center`: підпис стоїть по центру свого поля, як і
        // значення в ньому (`SET_INPUT_CLASS`), а не зсунутий лівіше.
        <span
          key={k}
          className="min-w-0 flex-1 text-center text-style-caption text-subtle"
        >
          {caption(k)}
        </span>
      ))}
      {/* RPE несе підпис у самій порожній клітинці, ✓ — без підпису;
          ширини ті самі, що в рядку. */}
      {showRpe ? <span data-set-slot="rpe" className={RPE_CELL_CLASS} /> : null}
      {showCheck ? (
        <span data-set-slot="check" className="w-[44px] shrink-0" />
      ) : null}
    </div>
  );
}
