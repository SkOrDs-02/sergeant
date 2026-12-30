/** Pure helpers for dashboard / analytics (kg, device-local week Mon–Sun, ADR-0078). */

import { deviceMondayStart } from "@sergeant/shared";
import { itemHasMeasureRecord } from "../domain/workouts/measureRecords.js";
import { itemHasVolume } from "../domain/workouts/measureItem.js";
import {
  isWorkingSet,
  positiveOrZero,
} from "../domain/workouts/setCompletion.js";

interface StatsSet {
  weightKg?: number | null | undefined;
  reps?: number | null | undefined;
  [key: string]: unknown;
}

export interface StatsItem {
  exerciseId?: string | null | undefined;
  type?: string | null | undefined;
  sets?: StatsSet[] | null | undefined;
  [key: string]: unknown;
}

interface StatsWorkout {
  startedAt?: string | null | undefined;
  endedAt?: string | null | undefined;
  items?: StatsItem[] | null | undefined;
  [key: string]: unknown;
}

/**
 * Формула Еплі для оцінки 1ПМ (1 повторний максимум).
 * Виноситься як публічна функція, щоб не дублюватись в Exercise.jsx і Progress.jsx.
 */
export const E1RM_REP_CAP = 10;

export function epley1rm(
  weightKg: number | null | undefined,
  reps: number | null | undefined,
): number {
  const wg = positiveOrZero(weightKg);
  const r = positiveOrZero(reps);
  if (wg <= 0 || r <= 0 || r > E1RM_REP_CAP) return 0;
  // Один повтор і є максимум: Епплі дала б w × 1.033 для 1×w, тобто «рекорд»
  // вище за вагу, яку людина реально підняла (аудит Фізрука 2026-11-29).
  if (r === 1) return wg;
  return wg * (1 + r / 30);
}

type ProgressionSet = {
  weightKg?: number | null | undefined;
  reps?: number | null | undefined;
};

/**
 * Підхід, від якого рахується наступний: найбільша вага, а при рівній вазі
 * більше повторів. Кеп Еплі тут не діє: понад `E1RM_REP_CAP` повторів 1ПМ не
 * оцінюється, але саме там верхівка діапазону для підсобних і ізоляції, і без
 * цього підказка зникала б на 11-му повторі.
 */
export function progressionTopSet<T extends ProgressionSet>(
  sets: readonly T[] | null | undefined,
): T | null {
  let top: T | null = null;
  let topW = 0;
  let topR = 0;
  for (const s of sets ?? []) {
    if (!isWorkingSet(s)) continue;
    const w = positiveOrZero(s?.weightKg);
    const r = positiveOrZero(s?.reps);
    if (w <= 0 || r <= 0) continue;
    if (w > topW || (w === topW && r > topR)) {
      top = s;
      topW = w;
      topR = r;
    }
  }
  return top;
}

/**
 * Оцінка 1ПМ для режиму повернення — на ТІЙ САМІЙ шкалі, що й
 * `collectStrengthSessionPoints` і піки в `computeExerciseBest`, але без
 * «нуля понад кеп»: повторів понад `E1RM_REP_CAP` рахуються як `E1RM_REP_CAP`
 * (людина зробила щонайменше стільки повторів із цією вагою, тож це нижня
 * межа, а не завищення Еплі на 15 повторах).
 *
 * AI-CONTEXT (аудит Фізрука 2026-11-29): раніше підказка брала e1RM БЕЗ кепу
 * (`20×12 → 28`), а сесії в історії — з кепом (`→ 0`). Вихід з режиму
 * повернення (≥90% зниженого піка) порівнював числа двох різних шкал і для
 * вправ на 11+ повторів був недосяжний: підказка йшла спіраллю 20→15→12.5→…
 */
export function epley1rmClamped(
  set: ProgressionSet | null | undefined,
): number {
  const w = positiveOrZero(set?.weightKg);
  const r = positiveOrZero(set?.reps);
  if (w <= 0 || r <= 0) return 0;
  return epley1rm(w, Math.min(r, E1RM_REP_CAP));
}

function roundToStep(x: number, step: number): number {
  const s = Number(step) || 1;
  return Math.round(x / s) * s;
}

/**
 * Зниження в режимі повернення: округлення ВНИЗ до кроку, але з підлогою
 * `min(вага, крок)` — ненульова вага ніколи не стає 0, а результат ніколи не
 * важчий за вихідну вагу. Раніше найближче округлення давало 0 для 1 кг −10%
 * і лишало 20 кг при −10% з кроком 5 (зниження зникало).
 */
function roundDownToStep(weight: number, reduction: number, step: number) {
  if (!(reduction > 0)) return weight;
  const s = Number(step) || 1;
  // Мале зниження (менше половини кроку) не варте стрибка на ціле крок вниз:
  // 20 кг −4% з кроком 5 мало б стати 15 (−25%). Лишаємо вагу.
  if (weight * reduction < s / 2) return weight;
  const floored = Math.floor((weight * (1 - reduction)) / s + 1e-9) * s;
  return Math.min(weight, Math.max(Math.min(weight, s), floored));
}

export interface ExercisePRResult {
  best1rm: number;
  bestSet: { weightKg: number; reps: number } | null;
  date: string | null;
}

/**
 * Повертає особистий рекорд по вправі: { best1rm, bestSet: {weightKg, reps}, date }.
 * Враховує всі тренування у `workouts`.
 */
export function getExercisePR(
  workouts: readonly StatsWorkout[] | null | undefined,
  exerciseId: string,
): ExercisePRResult {
  let best1rm = 0;
  let bestSet: ExercisePRResult["bestSet"] = null;
  let bestDate: string | null = null;
  for (const w of workouts || []) {
    for (const it of w.items || []) {
      // Лише «вага × повтори»: у вправи з виміром «лише повтори» вага — залишок
      // (як і для тоннажу, `itemHasVolume`), PR від неї хибний.
      if (it.exerciseId !== exerciseId || !itemHasVolume(it)) continue;
      for (const s of it.sets || []) {
        if (!isWorkingSet(s)) continue;
        const est = epley1rm(s.weightKg, s.reps);
        if (est > best1rm) {
          best1rm = est;
          bestSet = {
            weightKg: Number(s.weightKg) || 0,
            reps: Number(s.reps) || 0,
          };
          bestDate = w.startedAt || null;
        }
      }
    }
  }
  return { best1rm, bestSet, date: bestDate };
}

export interface TargetRepRange {
  min: number;
  max: number;
}

/**
 * Цільові діапазони повторів. ⚠️ Інженерний дефолт, не рішення власника:
 * числа взяті як загальновживані орієнтири і живуть в одному місці саме
 * для того, щоб їх можна було змінити однією правкою.
 */
export const TARGET_REP_RANGES = {
  compound: { min: 5, max: 8 },
  accessory: { min: 8, max: 12 },
  isolation: { min: 10, max: 15 },
} as const satisfies Record<string, TargetRepRange>;

/** Групи, де рух односуглобовий і вага росте дрібними кроками. */
const ISOLATION_GROUPS = new Set([
  "biceps",
  "triceps",
  "forearms",
  "calves",
  "core",
]);

/** Групи, де крок 2.5 кг на штанзі надто дрібний, щоб щось означати. */
const LOWER_BODY_GROUPS = new Set([
  "quadriceps",
  "hamstrings",
  "glutes",
  "full_body",
]);

/** Мінімум із каталогу, потрібний для вибору діапазону й кроку. */
export interface ExerciseProgressionHint {
  equipment?: string[] | readonly string[] | null | undefined;
  primaryGroup?: string | null | undefined;
}

/** М'який режим повернення — форма зрізу `computeOneRmAging`. */
export interface ReturnModeHint {
  returnMode?: boolean | undefined;
  returnReason?: string | null | undefined;
  reductionPct?: number | undefined;
  /**
   * Повернення після паузи вже пройшло перші сесії (≥2 після паузи): коли
   * стелю повторів узято, дозволено крок ваги. Без цього режим не закінчувався
   * б ніколи (аудит Фізрука 2026-11-29).
   */
  weightStepAllowed?: boolean | undefined;
  /**
   * Орієнтир 1ПМ режиму повернення (`reference1rm`). Коли задано, повтори і
   * вага в підказці не ростуть вище нього: у режимі повернення (особливо після
   * травми) прогресія не виводить e1RM за орієнтир.
   */
  reference1rm?: number | undefined;
}

/**
 * Відповідь про готовність перед тренуванням. Обидві шкали 1-5, де **1 =
 * погано, 5 = добре** (`soreness` читається як «як почуваються мʼязи», а не
 * «наскільки болить», щоб напрямок збігався зі `sleep`).
 *
 * Мітки часу тут навмисно немає: відповідь лежить у `Workout.wellbeing` того
 * тренування, тож протухає формою даних, а не таймером. Через це
 * `suggestNextSet` лишається чистою і не потребує ані `new Date()`, ані
 * переданого ззовні `now`.
 */
export interface ReadinessAnswer {
  sleep?: number | null | undefined;
  soreness?: number | null | undefined;
}

export type ReadinessLevel = "low" | "neutral" | "high";

/** Межі, затверджені founder-ом 2026-09-02. */
export const READINESS_LOW_AT = 2;
export const READINESS_HIGH_AT = 4;

function readinessScore(value: number | null | undefined): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 5) return null;
  return n;
}

/**
 * Правило найслабшої ланки: БУДЬ-ЯКА шкала ≤2 робить готовність низькою,
 * а високою вона стає лише коли ОБИДВІ ≥4.
 *
 * AI-CONTEXT: асиметрія навмисна і успадкована з `AI-DANGER` у
 * `suggestNextSet` — помилка «занизька вага» коштує одного легкого підходу,
 * «завищена» коштує травми. Тому один поганий сигнал уже дає підставу
 * ЗАПРОПОНУВАТИ легше, а пропозиція взяти більше вимагає згоди обох.
 * Наслідок для неповної відповіді: `{ sleep: 1 }` це `low`, а `{ sleep: 5 }`
 * (без `soreness`) лишається `neutral` — недомовка не підвищує навантаження.
 */
export function classifyReadiness(
  answer: ReadinessAnswer | null | undefined,
): ReadinessLevel {
  const sleep = readinessScore(answer?.sleep);
  const soreness = readinessScore(answer?.soreness);
  if (
    (sleep !== null && sleep <= READINESS_LOW_AT) ||
    (soreness !== null && soreness <= READINESS_LOW_AT)
  ) {
    return "low";
  }
  if (
    sleep !== null &&
    soreness !== null &&
    sleep >= READINESS_HIGH_AT &&
    soreness >= READINESS_HIGH_AT
  ) {
    return "high";
  }
  return "neutral";
}

export interface SuggestNextSetOptions {
  exercise?: ExerciseProgressionHint | null | undefined;
  aging?: ReturnModeHint | null | undefined;
  /** Відсутня чи нейтральна готовність лишає результат таким, як був. */
  readiness?: ReadinessAnswer | null | undefined;
  /**
   * Діапазон повторів із плану сесії програми (5×5 → 5–5), сильніший за
   * діапазон каталогу. Без нього — `targetRepRange(exercise)`.
   */
  targetReps?: TargetRepRange | null | undefined;
}

/**
 * Діапазон повторів виводиться з каталогу, а не задається в програмі: одна
 * таблиця на весь домен замість ручного проходу по всіх сесіях усіх програм.
 */
export function targetRepRange(
  exercise: ExerciseProgressionHint | null | undefined,
): TargetRepRange {
  const group = String(exercise?.primaryGroup ?? "");
  if (ISOLATION_GROUPS.has(group)) return TARGET_REP_RANGES.isolation;
  const equipment = exercise?.equipment ?? [];
  const isBarbell = Array.from(equipment).includes("barbell");
  return isBarbell ? TARGET_REP_RANGES.compound : TARGET_REP_RANGES.accessory;
}

/** Крок ваги: 5 кг там, де працюють великі групи зі штангою, інакше 2.5. */
export function weightStepKg(
  exercise: ExerciseProgressionHint | null | undefined,
): number {
  const equipment = Array.from(exercise?.equipment ?? []);
  const heavy =
    equipment.includes("barbell") &&
    LOWER_BODY_GROUPS.has(String(exercise?.primaryGroup ?? ""));
  return heavy ? 5 : 2.5;
}

export interface SuggestedNextSetResult {
  weightKg: number;
  reps: number;
  altWeightKg?: number;
  altReps?: number;
  /** Діапазон, у межах якого росли повтори. */
  targetReps: TargetRepRange;
  /** Вага навмисно не піднімається — режим повернення. */
  softMode: boolean;
  /** `layoff` | `injury` — причина м'якого режиму, `null` коли його немає. */
  returnReason: string | null;
  /**
   * Вага зросла, бо останній найважчий підхід дійшов до верху `targetReps`.
   * Ставить та гілка, що рахує вагу, тож екран причину не вгадує.
   */
  raisedFromCeiling?: true;
  /**
   * Полегшений варіант — рівно на крок ваги нижче за плановий, з повторами на
   * низу діапазону. Присутній ЛИШЕ при низькій готовності.
   */
  easedWeightKg?: number;
  easedReps?: number;
  /**
   * Що саме показує друга кнопка. Поля немає взагалі, коли готовність нічого
   * не сказала — так картка лишається однокнопковою, як була.
   */
  secondOption?: "easier" | "harder";
}

/**
 * Подвійна прогресія: спершу ростуть повтори в межах цільового діапазону,
 * після досягнення стелі додається вага і повтори повертаються на низ.
 *
 * AI-DANGER: у режимі повернення (пауза понад поріг або свіже зняття позначки
 * травми) підказка НЕ підвищує вагу — вона пропонує від зниженого орієнтира.
 * Це той самий контракт довіри тіла, що й `computeOneRmAging`: помилка
 * «занизька вага» коштує одного легкого підходу, «завищена» коштує травми.
 *
 * Це підказка, а не автомат: значення підставляється в поле і його можна
 * перебити. Повертає `null`, коли історії ще немає.
 *
 * Готовність (`options.readiness`) НЕ змінює плановий варіант — вона лише
 * додає другий. Нейтральна чи відсутня відповідь віддає рівно той самий
 * обʼєкт, що й до появи цієї опції.
 */
export function suggestNextSet(
  lastBestSet: StatsSet | null | undefined,
  options: SuggestNextSetOptions = {},
): SuggestedNextSetResult | null {
  const w = positiveOrZero(lastBestSet?.weightKg);
  const r = positiveOrZero(lastBestSet?.reps);
  if (w <= 0 || r <= 0) return null;

  const targetReps = options.targetReps ?? targetRepRange(options.exercise);
  const step = weightStepKg(options.exercise);
  const aging = options.aging;
  const readiness = classifyReadiness(options.readiness);

  /**
   * Полегшення — рівно один крок ваги вниз, з підлогою в один крок, щоб
   * легка вправа не пішла в нуль чи мінус. Крок, а не відсоток: він уже
   * означає «наскільки ця вправа рухається за раз» (`weightStepKg`) і завжди
   * лягає на легальний набір млинців. `Math.min` тримає інваріант, заради
   * якого все й робиться: полегшений варіант НІКОЛИ не важчий за плановий.
   */
  const ease = (
    plannedWeight: number,
  ): Pick<
    SuggestedNextSetResult,
    "easedWeightKg" | "easedReps" | "secondOption"
  > => ({
    easedWeightKg: Math.min(
      plannedWeight,
      Math.max(step, roundToStep(plannedWeight - step, step)),
    ),
    easedReps: targetReps.min,
    secondOption: "easier",
  });

  if (aging?.returnMode) {
    const reduction = Math.max(0, Number(aging.reductionPct) || 0) / 100;
    const base = {
      targetReps,
      softMode: true,
      returnReason: aging.returnReason ?? null,
    };
    if (reduction > 0) {
      // Орієнтир нижчий за останній підхід: знижуємо вагу, повтори з низу
      // діапазону. Округлення вниз, ніколи не важче за минулу вагу і не 0.
      const planned = roundDownToStep(w, reduction, step);
      return {
        weightKg: planned,
        reps: targetReps.min,
        ...base,
        // AI-DANGER: у режимі повернення «можна більше» не пропонується
        // НІКОЛИ, хай яка добра сьогодні готовність. Сенс режиму саме в тому,
        // щоб не піднімати вагу, і добре самопочуття після паузи чи травми —
        // не доказ, що тканина відновилась.
        ...(readiness === "low" ? ease(planned) : {}),
      };
    }
    // Остання сесія вже НА зниженому орієнтирі (або нижче) — друге зниження
    // не потрібне. Підказка веде людину ВПЕРЕД, інакше режим не закінчується
    // (аудит Фізрука 2026-11-29): повтори ростуть у межах діапазону, а коли
    // стелю взято і повернення вже пройшло перші сесії, дозволено крок ваги.
    // Перша ж сесія після паузи на стелі лишається на тій самій вазі
    // (канон §6: 60×8 → 60×5, а не 62.5).
    const atCeiling = r >= targetReps.max;
    // Прогресія не виводить e1RM за орієнтир режиму повернення (травма: 120×5
    // при орієнтирі 126 не має йти 120×6 → ×7 → ×8).
    const ref = Number(aging.reference1rm) || 0;
    const withinRef = (weight: number, reps: number) =>
      ref <= 0 || epley1rm(weight, Math.min(reps, E1RM_REP_CAP)) <= ref + 1e-9;
    const stepUp =
      atCeiling &&
      aging.weightStepAllowed === true &&
      withinRef(roundToStep(w + step, step), targetReps.min);
    const planned = stepUp ? roundToStep(w + step, step) : w;
    const nextReps = atCeiling ? targetReps.min : r + 1;
    return {
      weightKg: planned,
      reps:
        !atCeiling && !withinRef(planned, nextReps) ? Math.max(r, 1) : nextReps,
      ...base,
      ...(stepUp ? { raisedFromCeiling: true as const } : {}),
      ...(readiness === "low" ? ease(planned) : {}),
    };
  }

  if (r >= targetReps.max) {
    const planned = roundToStep(w + step, step);
    return {
      weightKg: planned,
      reps: targetReps.min,
      targetReps,
      softMode: false,
      returnReason: null,
      raisedFromCeiling: true,
      // «Важче» тут не пропонується: план і так піднімає вагу, а другий крок
      // угору за одну сесію — це вже не підказка, а стрибок.
      ...(readiness === "low" ? ease(planned) : {}),
    };
  }

  return {
    weightKg: w,
    reps: r + 1,
    altWeightKg: roundToStep(w + step, step),
    altReps: targetReps.min,
    targetReps,
    softMode: false,
    returnReason: null,
    ...(readiness === "low" ? ease(w) : {}),
    ...(readiness === "high" ? { secondOption: "harder" as const } : {}),
  };
}

/** Скільки полегшень поспіль означає «схоже, план завищений». */
export const EASING_STREAK_THRESHOLD = 3;

/**
 * Скільки разів ПОСПІЛЬ людина обрала полегшений варіант на цій вправі,
 * рахуючи від найсвіжішого заняття назад.
 *
 * Одиниця лічби — ПОЯВА ВПРАВИ у ЗАВЕРШЕНОМУ тренуванні, не підхід: три
 * полегшені підходи в одному занятті це один випадок, а не три.
 *
 * Що НЕ скидає лічильник: тренування, де цієї вправи не було (пропуск), і
 * незавершене тренування. Рахується послідовність появ вправи, а не
 * календар, тож перерва в тиждень стрічку не обнуляє — «погано спав» тричі
 * поспіль лишається сигналом і з паузами між заняттями.
 *
 * Що скидає: будь-який `planned` чи `harder` на цій вправі. Відсутнє
 * `chosenVariant` читається як `planned`, тож історія до появи готовності
 * стрічку обриває, а не продовжує.
 *
 * Значення ПОХІДНЕ і навмисно не зберігається: правка завершеного тренування
 * має одразу відбитись на лічильнику, а збережене число розійшлося б із тим,
 * що людина бачить в історії.
 */
export function countConsecutiveEasings(
  workouts: readonly StatsWorkout[] | null | undefined,
  exerciseId: string,
): number {
  if (!Array.isArray(workouts) || !exerciseId) return 0;
  const ordered = [...workouts]
    .filter((wk) => Boolean(wk?.endedAt))
    .sort((a, b) => compareIsoDesc(a?.startedAt, b?.startedAt));

  let streak = 0;
  for (const workout of ordered) {
    const items: StatsItem[] = Array.isArray(workout?.items)
      ? workout.items
      : [];
    const item = items.find((it) => it?.exerciseId === exerciseId);
    if (!item) continue; // вправи не було — ні плюс, ні скидання
    if (item["chosenVariant"] !== "easier") break;
    streak += 1;
  }
  return streak;
}

/**
 * Newest-first ISO-timestamp comparator. Unparseable/missing timestamps
 * sink to the bottom so one malformed entry never hides valid rows.
 * Shared by every "sort by startedAt/at desc" call-site across workouts,
 * measurements, and exercise history.
 */
export function compareIsoDesc(
  aIso: string | null | undefined,
  bIso: string | null | undefined,
): number {
  const at = aIso ? Date.parse(aIso) : NaN;
  const bt = bIso ? Date.parse(bIso) : NaN;
  const aOk = Number.isFinite(at);
  const bOk = Number.isFinite(bt);
  if (!aOk && !bOk) return 0;
  if (!aOk) return 1;
  if (!bOk) return -1;
  return bt - at;
}

/**
 * Тоннаж ОДНІЄЇ вправи, кг.
 *
 * Винесено з `workoutTonnageKg` (аудит `unification-modules.md` §1.4,
 * перезамір 2026-09-15). Канон рахував тоннаж лише по тренуванню цілком,
 * тож усі, кому був потрібен розріз ПО ВПРАВІ — чат, тижневий дайджест,
 * мобільний дашборд — писали внутрішній цикл своєю рукою. Пʼять копій, і
 * три з них загубили `type === "strength"`:
 * `chatActions/fizrukActions/analytics.ts` (там фільтр був по назві й
 * мʼязу, тип не перевірявся зовсім) і обидві мобільні
 * (`coachSnapshot.ts`, `weeklyDigestAggregates.ts`).
 *
 * Чому фільтр обовʼязковий: `WorkoutItem.sets` — поле необовʼязкове, але
 * НЕ звужене за `type`, тож вправа типу `distance` чи `time` може нести
 * підходи так само, як силова. Копія без фільтра додасть їх до тоннажу, і
 * розбіжність буде тиха — число просто більше за те, що показує екран
 * Вправи.
 *
 * AI-DANGER: фільтр СТРОГИЙ — вправа без `type` дає 0, а не тоннаж. На
 * вебі це безпечно, бо `WorkoutItem.type` там обовʼязковий. На МОБІЛЬНОМУ
 * це не так: `apps/mobile/src/modules/fizruk/hooks/useFizrukWorkouts.ts:42`
 * оголошує `type?:` необовʼязковим, і дві мобільні копії тоннажу
 * (`coachSnapshot.ts`, `weeklyDigestAggregates.ts`) навмисно НЕ переведені
 * сюди: спроба 2026-09-15 повалила два їхні тести, бо фікстури не несуть
 * `type` зовсім, і обʼєм тижня став нулем. Перш ніж зводити мобілку на цей
 * канон, треба переконатись на РЕАЛЬНИХ даних, що `type` там заповнений —
 * інакше фікс уніфікації обнулить людям тижневий обʼєм. Розбір — у
 * `docs/work/specs/audits/unification-modules.md` §1.4.
 *
 * Коерція `positiveOrZero` лишається тут, а не на call-site-ах: дані
 * приходять із SQLite і з сервера, де числове поле може приїхати рядком.
 */
export function itemTonnageKg(item: StatsItem | null | undefined): number {
  // Обʼєм `кг×повт` лише для вага × повтори (спека типу виміру): час і
  // дистанція відсікаються за типом item-а, «лише повтори» — за `measure`
  // (рядок цього типу поля ваги не показує, тож вага там — залишок).
  if (!item || !itemHasVolume(item)) return 0;
  let t = 0;
  for (const s of item.sets || []) {
    // Розминка й незроблене поза обʼємом (П-Фз3-1, спека прапорця).
    if (!isWorkingSet(s)) continue;
    t += positiveOrZero(s.weightKg) * positiveOrZero(s.reps);
  }
  return t;
}

export function workoutTonnageKg(w: StatsWorkout | null | undefined): number {
  let t = 0;
  for (const it of w?.items || []) {
    t += itemTonnageKg(it);
  }
  return t;
}

/**
 * @param nowMs Тестовий шов для незавершеного тренування (`endedAt` ще
 * немає), дефолт `Date.now()`. Канон для двох байт-майже-ідентичних копій
 * (`docs/work/specs/audits/unification-modules.md` §2.20).
 */
export function workoutDurationSec(
  w: StatsWorkout | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!w?.startedAt) return 0;
  const start = Date.parse(w.startedAt);
  const end = w.endedAt ? Date.parse(w.endedAt) : nowMs;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 1000));
}

/**
 * Кількість вправ, де є хоча б один зафіксований «рекорд»: оцінка Еплі для
 * ваги × повтори, найдовший підхід для вправ на час і дистанцію (спека типу
 * виміру; рухає видиме число — частина бампу `METRICS_VERSION`).
 */
export function personalRecordsExerciseCount(
  workouts: readonly StatsWorkout[] | null | undefined,
): number {
  const by: Record<string, number> = {};
  for (const w of workouts || []) {
    for (const it of w.items || []) {
      const exId = it.exerciseId;
      if (!exId) continue;
      if (itemHasMeasureRecord(it)) {
        by[exId] = by[exId] || 1;
        continue;
      }
      if (!itemHasVolume(it)) continue;
      for (const s of it.sets || []) {
        if (!isWorkingSet(s)) continue;
        const est = epley1rm(s.weightKg, s.reps);
        if (!est) continue;
        if (!by[exId] || est > by[exId]) by[exId] = est;
      }
    }
  }
  return Object.keys(by).length;
}

/**
 * Тиждень за годинником ПРИСТРОЮ (ADR-0078, рішення власника 2026-09-29), як у
 * `computeWeeklyTotals`: понеділок 00:00 локального часу. Якір — `endedAt`
 * (момент зарахування тренування), той самий, що в `computeWeeklyTotals`,
 * тижневому стріку й `streakDays`: так лічильники одного екрана не
 * розходяться на сесії через північ понеділка, а сума днів графіка дорівнює
 * тижневому обʼєму. `startedAt` — лише запасний якір, коли `endedAt` не
 * розбирається. (День-за-`startedAt` з data-37 стосується «Закрито сьогодні»
 * й Звітів, не тижневих лічильників.)
 */
function workoutAnchorMs(w: StatsWorkout): number {
  const ended = w.endedAt ? Date.parse(w.endedAt) : NaN;
  if (Number.isFinite(ended)) return ended;
  return w.startedAt ? Date.parse(w.startedAt) : NaN;
}

/** Індекс дня (0=Пн … 6=Нд) за локальним календарем пристрою. */
function deviceWeekdayIndex(t: number): number {
  return (new Date(t).getDay() + 6) % 7;
}

/** `[понеділок, наступний понеділок)` тижня, що містить `nowMs`. */
function deviceWeekBounds(nowMs: number): { start: number; end: number } {
  const start = deviceMondayStart(nowMs);
  // Не `start + 7×24h`: DST-тиждень триває 167/169 год (середина наступного
  // понеділка не виходить за межі дня навіть із ±1h люфтом).
  const end = deviceMondayStart(start + 7 * 86_400_000 + 43_200_000);
  return { start, end };
}

export interface WeeklyVolumeSeries {
  weekStartMs: number;
  volumeKg: number[];
  /**
   * Індекс сьогоднішнього дня (0=Пн … 6=Нд). Дні після нього ще не настали:
   * їхні нулі — «ще не було», а не «нуль обʼєму», і графік їх не малює.
   */
  todayIndex: number;
}

/**
 * 7 значень (Пн…Нд) для поточного календарного тижня за годинником пристрою,
 * кг×повторення за день. `nowMs` — тестовий шов, дефолт `Date.now()`.
 */
export function weeklyVolumeSeriesNow(
  workouts: readonly StatsWorkout[] | null | undefined,
  nowMs: number = Date.now(),
): WeeklyVolumeSeries {
  const { start: week0, end: weekEnd } = deviceWeekBounds(nowMs);
  const vol = [0, 0, 0, 0, 0, 0, 0];

  for (const w of workouts || []) {
    if (!w.endedAt) continue;
    const t = workoutAnchorMs(w);
    if (!Number.isFinite(t) || t < week0 || t >= weekEnd) continue;
    const idx = deviceWeekdayIndex(t);
    // Під strict-index `vol[idx]` дає `number | undefined`, хоча
    // інваріант 0..6 гарантує визначеність — narrow-имо явно через
    // `?? 0`, щоб уникнути non-null assertion.
    vol[idx] = (vol[idx] ?? 0) + workoutTonnageKg(w);
  }
  const todayIndex = deviceWeekdayIndex(nowMs);
  return { weekStartMs: week0, volumeKg: vol, todayIndex };
}

export function formatCompactKg(kg: number | null | undefined): string {
  const n = Number(kg) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function completedWorkoutsCount(
  workouts: readonly StatsWorkout[] | null | undefined,
): number {
  return (workouts || []).filter((w) => w.endedAt).length;
}

/**
 * Скільки завершених тренувань у поточному тижні пристрою (Пн–Нд, ADR-0078).
 * Той самий годинник і якір (`endedAt`, запасний `startedAt`), що й `weeklyVolumeSeriesNow` і
 * `computeWeeklyTotals`. `nowMs` — тестовий шов.
 */
export function countCompletedInCurrentWeek(
  workouts: readonly StatsWorkout[] | null | undefined,
  nowMs: number = Date.now(),
): number {
  const { start, end } = deviceWeekBounds(nowMs);
  let n = 0;
  for (const w of workouts || []) {
    if (!w.endedAt) continue;
    const t = workoutAnchorMs(w);
    if (Number.isFinite(t) && t >= start && t < end) n += 1;
  }
  return n;
}

export function totalCompletedVolumeKg(
  workouts: readonly StatsWorkout[] | null | undefined,
): number {
  let s = 0;
  for (const w of workouts || []) {
    if (!w.endedAt) continue;
    s += workoutTonnageKg(w);
  }
  return s;
}
