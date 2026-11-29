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
import {
  MAX_DISTANCE_M,
  MAX_DURATION_SEC,
  MAX_REPS,
  MAX_WEIGHT_KG,
} from "../../lib/numericBounds";
import { fmtLoose } from "../../lib/numberFmt";
import { SetSteppers } from "./SetSteppers";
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
    ((patch: { weightKg?: number; reps?: number }) => void) | undefined;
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

// Колонка RPE має ширину `RPE_CELL_CLASS` (`w-11` на обох типах
// вказівника: порожня клітинка несе підпис «RPE», фідбек власника
// 2026-11-19), і шапка бере той самий клас, тож сітка не пливе.
// Кошика в рядку більше немає (рішення founder-а 2026-11-18): «Видалити
// підхід» стоїть дією під рядками (`WorkoutItemCard`), а його 44 px +
// проміжок віддано полям.

// `px-2`, не `px-3`: поле секунд чи метрів мусить вміщати плейсхолдер
// діапазону плану («20–40») і чотиризначне число; з `px-3` у двопольному
// рядку на 390 px він різався до «20–4(» (зйомка 2026-11-18).
const INPUT_CLASS =
  "bg-bg px-2 font-semibold tabular-nums placeholder:font-normal read-only:opacity-70 read-only:cursor-not-allowed";

type FieldKey = "weight" | "reps" | "distance" | "time";

/** Поля рядка в порядку колонок: кг, повт, м, с. */
export function rowFields(measure: ExerciseMeasure): FieldKey[] {
  const f = measureFields(measure);
  return (["weight", "reps", "distance", "time"] as const).filter((k) => f[k]);
}

/** Ціле значення поля секунд чи метрів і чи вписане число було понад стелю. */
function parseIntField(
  raw: string,
  max: number,
): { value: number; over: boolean } {
  const parsed = clampNumericInput(raw, Number.MAX_SAFE_INTEGER);
  return {
    value: Math.floor(Math.min(parsed, max)),
    over: parsed > max,
  };
}

function ghostText(ghost: WorkoutSet, fields: FieldKey[]): string {
  return fields
    .map((k) =>
      k === "weight"
        ? fmtLoose(ghost.weightKg ?? 0)
        : k === "reps"
          ? String(ghost.reps ?? 0)
          : k === "time"
            ? String(ghost.durationSec ?? 0)
            : String(ghost.distanceM ?? 0),
    )
    .join("×");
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
  const [overflow, setOverflow] = useState<"time" | "distance" | null>(null);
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

  // Панель кроків: лише активний незарахований рядок «кг × повт» у живій
  // сесії (✓ є лише там). База кроку — значення рядка, а порожнє поле бере
  // «було», яке людина й так бачить плейсхолдером.
  const showSteppers =
    weightStepKg !== undefined &&
    isCurrent &&
    !isReadOnly &&
    !done &&
    showCheck &&
    countBy === "reps" &&
    fields.includes("weight");
  const baseWeight = set.weightKg || ghostSet?.weightKg || 0;
  const baseReps = set.reps || ghostSet?.reps || 0;
  // Рядок із `done: false` значень не зараховує, тож другу величину можна
  // зафіксувати разом зі stepped: інакше ✓ «з минулого разу» перетре повтори.
  // Без прапорця ненульові повтори самі зарахували б підхід.
  const keepOther = set.done === false;
  const stepWeight = (weightKg: number) => {
    if (!onChangeValues) return onChangeWeight(weightKg);
    onChangeValues({
      weightKg,
      ...(keepOther && baseReps > 0 ? { reps: baseReps } : {}),
    });
  };
  const stepReps = (reps: number) => {
    if (!onChangeValues) return onChangeReps(reps);
    onChangeValues({
      reps,
      ...(keepOther && baseWeight > 0 ? { weightKg: baseWeight } : {}),
    });
  };

  const ghostLabel = ghostSet ? ghostText(ghostSet, fields) : null;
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
        ? mr.fillMetersAria
        : ss.fillRepsAria;
  // Знімається лише ЯВНА позначка: рядок, зарахований за значеннями без
  // прапорця (людина вписала повтори й тапає ✓), як і раніше підтверджує
  // підхід і стартує відпочинок, а не гасне.
  const explicitlyDone = done && set.done === true && Boolean(onSetDone);
  const checkAria = done
    ? `${sr.numberAriaPrefix} ${setNumber}: ${explicitlyDone ? sd.doneAria : sr.doneAriaLabel}`
    : filledNotDone && onSetDone
      ? `${sr.numberAriaPrefix} ${setNumber}: ${sd.markDoneAria.replace("{values}", ghostText(set, fields))}`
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

  const intInput = (key: "reps" | "time" | "distance") => {
    const isCount =
      (key === "reps" && countBy === "reps") ||
      (key === "time" && countBy === "time") ||
      (key === "distance" && countBy === "distance");
    const value =
      key === "reps"
        ? set.reps
        : key === "time"
          ? set.durationSec
          : set.distanceM;
    const ghostValue =
      key === "reps"
        ? ghostSet?.reps
        : key === "time"
          ? ghostSet?.durationSec
          : ghostSet?.distanceM;
    const placeholder =
      ghostSet && ghostValue != null
        ? String(ghostValue)
        : key === "time" && timePlaceholder && !isReadOnly
          ? timePlaceholder
          : "";
    const max =
      key === "reps"
        ? MAX_REPS
        : key === "time"
          ? MAX_DURATION_SEC
          : MAX_DISTANCE_M;
    const aria =
      key === "reps"
        ? sr.repsAriaLabel
        : key === "time"
          ? mr.secAriaLabel
          : mr.metersAriaLabel;
    const errorId =
      key !== "reps" && overflow === key
        ? `set-${setNumber}-${key}-error`
        : undefined;
    return (
      <div key={key} className="min-w-0 flex-1">
        <Input
          ref={isCount ? countRef : undefined}
          size="sm"
          className={INPUT_CLASS}
          type="number"
          inputMode="numeric"
          placeholder={placeholder}
          min={0}
          max={max}
          step={1}
          aria-label={aria}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          value={Number(value) || ""}
          readOnly={isReadOnly}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            if (key === "reps") {
              onChangeReps(clampNumericInput(e.target.value, MAX_REPS));
              return;
            }
            const { value: n, over } = parseIntField(e.target.value, max);
            setOverflow(over ? key : null);
            if (key === "time") onChangeDuration?.(n);
            else onChangeDistance?.(n);
          }}
        />
      </div>
    );
  };

  const overflowText =
    overflow === "time"
      ? mr.tooManySec.replace("{max}", String(MAX_DURATION_SEC))
      : overflow === "distance"
        ? mr.tooManyMeters.replace("{max}", String(MAX_DISTANCE_M))
        : null;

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
          ) : (
            intInput(k)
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
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
              "disabled:cursor-not-allowed",
              done
                ? // Зроблений рядок читається з першого погляду: заливка
                  // основного темного кольору (як у відміченого чекбокса
                  // розминки), а не ледь помітний `bg-panelHi` проти `bg-panel`.
                  "border-text bg-text text-bg hover:opacity-90"
                : ghostSet
                  ? "border-line bg-panel text-text hover:bg-panelHi"
                  : "border-line bg-panel text-text opacity-70 hover:opacity-100",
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
          weightKg={baseWeight}
          reps={baseReps}
          stepKg={weightStepKg}
          onStepWeight={stepWeight}
          onStepReps={stepReps}
        />
      ) : null}
      {overflowText && (
        <p
          id={`set-${setNumber}-${overflow}-error`}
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
          ? mr.columnSec
          : mr.columnMeters;
  return (
    <div
      className="flex items-center gap-2 px-1 -mx-1"
      aria-hidden
      data-set-header
    >
      <span className={SET_NUMBER_CELL_CLASS} />
      {fields.map((k) => (
        <span key={k} className="flex-1 px-3 text-style-caption text-subtle">
          {caption(k)}
        </span>
      ))}
      {/* RPE несе підпис у самій порожній клітинці, ✓ — без підпису;
          ширини ті самі, що в рядку. */}
      {showRpe ? <span data-set-slot="rpe" className={RPE_CELL_CLASS} /> : null}
      {showCheck ? (
        <span data-set-slot="check" className="w-11 shrink-0" />
      ) : null}
    </div>
  );
}
