/**
 * Виміряний TDEE з фактичного енергобалансу.
 *
 * Чистий домен: вхід уже має day-key, жодних Date.now/DOM/storage.
 */

/** Емпірична енергія зміни 1 кг маси тіла (вода і глікоген включені). */
export const KCAL_PER_KG = 7700;
/**
 * Півперіод EMA, яким тренд ваги рахувався ДО logic-05. Сам тренд тепер
 * береться з лінійної регресії (див. `weightTrendEma`), і константа в
 * розрахунку не бере участі; лишена, бо це частина публічного експорту
 * пакета.
 */
export const WEIGHT_EMA_HALF_LIFE_DAYS = 7;
export const MIN_COMPLETE_DAYS = 10;
export const MIN_WEIGHT_POINTS = 4;
export const MAX_WEEKLY_GOAL_DELTA_RATIO = 0.1;

/**
 * Частка чинної цілі, від якої день вважається повно залогованим.
 *
 * Раніше повнота міряласьa кількістю прийомів (`mealCount >= 3`), і це
 * промахувалось В ОБИДВА боки:
 *
 *   - три перекуси по 100 ккал давали «повний день» на 300 ккал. Занижене
 *     споживання занижує TDEE, занижений TDEE ріже ціль — рівно та
 *     спіраль, проти якої ворота й ставили;
 *   - хто їсть двічі на добу (інтервальне голодування, OMAD), НІКОЛИ не
 *     набирав 10 повних днів, тож фіча для нього просто не вмикалась.
 *     Лічильник прийомів вимірює не повноту логу, а харчову звичку.
 *
 * Частка від власної цілі людини вільна від обох: один прийом на 2000 ккал
 * — це повний день, а три перекуси на 300 — ні.
 *
 * 0.6 — навмисно низько. Ворота мусять відсіювати ЯВНО недолог, а не
 * судити дні дефіциту: людина на дієті цілком може з'їсти 70% цілі, і це
 * чесний повний день, який алгоритм зобовʼязаний побачити.
 *
 * Не плутати з `MIN_MEAL_TYPES_FOR_COMPLETE_DAY` (`quickStats.ts`, ≥3 типи
 * прийомів, канон §5.2): там «повний день» для звітів і дефіциту, тут «чи
 * достатньо калорій, щоб не занизити виміряний TDEE». Питання різні, тож і
 * правила різні.
 *
 * ЦЕ ПРОКСІ, а не контракт канону §5.2. Канон каже «неповний день
 * позначається», тобто позначку ставить ЛЮДИНА; такого прапорця в моделі
 * немає, і доки його немає, будь-яка автоматика тут — здогадка. Заводити
 * прапорець — окрема продуктова робота, не рефакторинг.
 */
export const MIN_LOGGED_GOAL_SHARE = 0.6;

/**
 * Чи можна вважати день повно залогованим.
 *
 * `goalKcal` — чинна ціль людини; коли її ще немає (перший запуск до
 * сіду), падаємо на лічильник прийомів: краще груба евристика, ніж
 * жодної.
 *
 * `mealOccasions` — саме ПРИЙОМИ, не рядки журналу. Фото, збережене
 * кількома рядками одного прийому, не є кількома прийомами; на боці web
 * це `DaySummary.loggedMealTypesCount`, і його докстрінг прямо забороняє
 * брати сюди `mealCount`.
 */
export function isDayFullyLogged(
  kcal: number,
  mealOccasions: number,
  goalKcal: number | null,
): boolean {
  if (!Number.isFinite(kcal) || kcal <= 0) return false;
  if (goalKcal == null || !Number.isFinite(goalKcal) || goalKcal <= 0) {
    return mealOccasions >= 3;
  }
  return kcal >= goalKcal * MIN_LOGGED_GOAL_SHARE;
}

export interface WeightPoint {
  dateKey: string;
  weightKg: number;
}

export interface IntakeDay {
  dateKey: string;
  kcal: number;
  complete: boolean;
}

export interface WeightTrend {
  startKg: number;
  endKg: number;
  deltaKg: number;
  spanDays: number;
}

export interface MeasuredTdeeResult {
  averageIntakeKcal: number;
  weightDeltaKg: number;
  days: number;
  tdeeKcal: number;
  completeDays: number;
  weightPoints: number;
}

export function measuredTdeeFromBalance(
  averageIntakeKcal: number,
  weightDeltaKg: number,
  days: number,
): number | null {
  if (
    !Number.isFinite(averageIntakeKcal) ||
    averageIntakeKcal <= 0 ||
    !Number.isFinite(weightDeltaKg) ||
    !Number.isFinite(days) ||
    days <= 0
  ) {
    return null;
  }
  const tdeeKcal = averageIntakeKcal - (weightDeltaKg * KCAL_PER_KG) / days;
  return Number.isFinite(tdeeKcal) && tdeeKcal > 0
    ? Math.round(tdeeKcal)
    : null;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(key: string): number | null {
  if (!DAY_KEY_RE.test(key)) return null;
  const [year, month, day] = key.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const value = Date.UTC(year, month - 1, day) / 86_400_000;
  return Number.isFinite(value) ? value : null;
}

/**
 * Тренд ваги за вікно: нахил лінійної регресії (найменші квадрати) за днями.
 *
 * Назва історична (`Ema`): до logic-05 тут була EMA з півперіодом 7 днів,
 * але `startKg` брався СИРИМ першим заміром, а `endKg` ЗГЛАДЖЕНИМ. На
 * 14-денному вікні EMA відстає від реальної ваги приблизно на половину
 * зміни, тож `deltaKg` виходила вдвічі заниженою: схуднення на 0,1 кг/день
 * давало TDEE ≈2358 замість 2770, а випадковий «водяний» перший замір
 * роздував його на 300+ ккал. Автоматика щотижня зсувала ціль на цю
 * похибку, без участі людини.
 *
 * Регресія порівнює однаково оброблені точки: усі заміри входять одним
 * фітом, лага немає, а один аномальний замір розмазується по 13 днях
 * нахилу замість того, щоб зсунути весь старт. Це лишається «трендом ваги,
 * а не сирою вагою» зі спеки; відкинуте просте порівняння перший-проти-
 * останнього саме тому, що воно віддає весь шум двом крайнім точкам.
 *
 * `deltaKg = нахил × spanDays`; `startKg`/`endKg` — значення регресійної
 * лінії на першому й останньому днях, тож `endKg - startKg === deltaKg`.
 */
export function weightTrendEma(
  points: readonly WeightPoint[],
): WeightTrend | null {
  const clean = points
    .map((point) => ({ ...point, day: dayNumber(point.dateKey) }))
    .filter(
      (point): point is WeightPoint & { day: number } =>
        point.day !== null &&
        Number.isFinite(point.weightKg) &&
        point.weightKg > 0,
    )
    .sort((a, b) => a.day - b.day);
  if (clean.length < 2) return null;

  const firstDay = clean[0]!.day;
  const spanDays = clean[clean.length - 1]!.day - firstDay;
  if (spanDays <= 0) return null;

  // x — дні від першого заміру: так суми лишаються малими й без втрати точності.
  const n = clean.length;
  const meanX = clean.reduce((sum, p) => sum + (p.day - firstDay), 0) / n;
  const meanY = clean.reduce((sum, p) => sum + p.weightKg, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const point of clean) {
    const dx = point.day - firstDay - meanX;
    sxx += dx * dx;
    sxy += dx * (point.weightKg - meanY);
  }
  // spanDays > 0 гарантує хоча б два різні x, отже sxx > 0.
  const slopeKgPerDay = sxy / sxx;
  const startKg = meanY - slopeKgPerDay * meanX;
  const deltaKg = slopeKgPerDay * spanDays;
  return { startKg, endKg: startKg + deltaKg, deltaKg, spanDays };
}

/** Мінімальний розмах вікна замірів ваги: коротше — це шум води, не тренд. */
export const MIN_WEIGHT_SPAN_DAYS = 7;
/** Правдоподібний діапазон виміряного TDEE; поза ним результат відкидається. */
export const MIN_PLAUSIBLE_TDEE_KCAL = 1000;
export const MAX_PLAUSIBLE_TDEE_KCAL = 6000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Один замір на день: кілька замірів доби згортаються в медіану. */
function oneWeightPerDay(points: readonly WeightPoint[]): WeightPoint[] {
  const byDay = new Map<string, number[]>();
  for (const point of points) {
    const list = byDay.get(point.dateKey);
    if (list) list.push(point.weightKg);
    else byDay.set(point.dateKey, [point.weightKg]);
  }
  return [...byDay].map(([dateKey, values]) => ({
    dateKey,
    weightKg: median(values),
  }));
}

export type MeasuredTdeeFailureReason =
  /** Мало повних днів споживання (< `MIN_COMPLETE_DAYS`). */
  | "intake-days"
  /** Мало днів із зважуванням (< `MIN_WEIGHT_POINTS`). */
  | "weight-days"
  /** Зважування покривають менше `MIN_WEIGHT_SPAN_DAYS` днів. */
  | "weight-span"
  /** Усередині вікна ваги замало повних днів споживання. */
  | "intake-window"
  /** Результат поза правдоподібним діапазоном. */
  | "implausible";

export type MeasuredTdeeStatus =
  | { ok: true; result: MeasuredTdeeResult }
  | {
      ok: false;
      reason: MeasuredTdeeFailureReason;
      /** Скільки є зараз (днів); для `implausible` — 0. */
      have: number;
      /** Скільки потрібно; для `implausible` — 0. */
      need: number;
    };

const fail = (
  reason: MeasuredTdeeFailureReason,
  have: number,
  need: number,
): MeasuredTdeeStatus => ({ ok: false, reason, have, need });

/**
 * Виміряний TDEE з причиною відмови. `ok: false` означає «недостатньо
 * даних»: <10 повних днів, <4 днів із вагою, розмах замірів <7 днів,
 * <7 повних днів споживання всередині вікна ваги, або результат поза
 * правдоподібним діапазоном. Споживання усереднюється лише по вікну ваги.
 */
export function measuredTdeeStatus(
  intakeDays: readonly IntakeDay[],
  weights: readonly WeightPoint[],
): MeasuredTdeeStatus {
  const complete = intakeDays.filter(
    (day) =>
      day.complete &&
      dayNumber(day.dateKey) !== null &&
      Number.isFinite(day.kcal) &&
      day.kcal > 0,
  );
  const cleanWeights = oneWeightPerDay(
    weights.filter(
      (point) =>
        dayNumber(point.dateKey) !== null &&
        Number.isFinite(point.weightKg) &&
        point.weightKg > 0,
    ),
  );
  if (complete.length < MIN_COMPLETE_DAYS) {
    return fail("intake-days", complete.length, MIN_COMPLETE_DAYS);
  }
  if (cleanWeights.length < MIN_WEIGHT_POINTS) {
    return fail("weight-days", cleanWeights.length, MIN_WEIGHT_POINTS);
  }
  const trend = weightTrendEma(cleanWeights);
  if (!trend || trend.spanDays < MIN_WEIGHT_SPAN_DAYS) {
    return fail("weight-span", trend?.spanDays ?? 0, MIN_WEIGHT_SPAN_DAYS);
  }
  const weightKeys = cleanWeights.map((point) => point.dateKey).sort();
  const firstKey = weightKeys[0]!;
  const lastKey = weightKeys[weightKeys.length - 1]!;
  const inWindow = complete.filter(
    (day) => day.dateKey >= firstKey && day.dateKey <= lastKey,
  );
  if (inWindow.length < MIN_WEIGHT_SPAN_DAYS) {
    return fail("intake-window", inWindow.length, MIN_WEIGHT_SPAN_DAYS);
  }
  const averageIntakeKcal =
    inWindow.reduce((sum, day) => sum + day.kcal, 0) / inWindow.length;
  const tdeeKcal = measuredTdeeFromBalance(
    averageIntakeKcal,
    trend.deltaKg,
    trend.spanDays,
  );
  if (
    tdeeKcal === null ||
    tdeeKcal < MIN_PLAUSIBLE_TDEE_KCAL ||
    tdeeKcal > MAX_PLAUSIBLE_TDEE_KCAL
  ) {
    return fail("implausible", 0, 0);
  }
  return {
    ok: true,
    result: {
      averageIntakeKcal: Math.round(averageIntakeKcal),
      weightDeltaKg: trend.deltaKg,
      days: trend.spanDays,
      tdeeKcal,
      completeDays: inWindow.length,
      weightPoints: cleanWeights.length,
    },
  };
}

/** Сумісна обгортка над `measuredTdeeStatus`: `null`, коли даних недостатньо. */
export function measuredTdee(
  intakeDays: readonly IntakeDay[],
  weights: readonly WeightPoint[],
): MeasuredTdeeResult | null {
  const status = measuredTdeeStatus(intakeDays, weights);
  return status.ok ? status.result : null;
}

export function clampGoalDelta(
  proposedKcal: number,
  currentKcal: number,
  bmrKcal: number,
): number {
  const floor = Number.isFinite(bmrKcal) ? bmrKcal : 0;
  // Нема валідної пропозиції: лишаємо поточну ціль (не нижче підлоги BMR).
  if (!Number.isFinite(proposedKcal)) {
    return Number.isFinite(currentKcal)
      ? Math.round(Math.max(floor, currentKcal))
      : Math.round(floor);
  }
  // Нема валідної поточної цілі: крок обмежити нічим, береться пропозиція,
  // але під підлогою BMR. NaN назовні не виходить ніколи.
  if (!Number.isFinite(currentKcal)) {
    return Math.round(Math.max(floor, proposedKcal));
  }
  const safeCurrent = Math.max(1, currentKcal);
  const lower = safeCurrent * (1 - MAX_WEEKLY_GOAL_DELTA_RATIO);
  const upper = safeCurrent * (1 + MAX_WEEKLY_GOAL_DELTA_RATIO);
  const clamped = Math.min(upper, Math.max(lower, proposedKcal));
  // Підлога BMR сильніша за тижневий ліміт кроку.
  return Math.round(Math.max(floor, clamped));
}
