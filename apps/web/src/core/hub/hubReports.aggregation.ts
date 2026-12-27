/**
 * Pure cross-module aggregation for Hub-Reports.
 *
 * До цього вся логіка жила всередині `useReportData` у HubReports.tsx —
 * inline-замикання, які напряму читали `localStorage`/`safeReadLS`. Це не
 * давало юніт-тестувати агрегацію без jsdom + localStorage-мокінгу і взагалі
 * без рендера HubReports. Цей модуль витягує **тільки чисті агрегатори**:
 * вхід — десеріалізовані структури (масив тренувань, масив транзакцій,
 * routine-state, nutrition-log) + dateSet; вихід — `{count|total|pct, daily}`.
 *
 * HubReports.tsx тепер тонка обгортка: читає LS → передає сюди → отримує
 * `ReportData` → рендерить. Усі snapshot-тести у `hubReports.aggregation.test.ts`
 * покривають саме цей модуль.
 */

import { parseFizrukWorkouts } from "@shared/lib/ui/parseFizrukWorkouts";
import { calcFinykSpendingByDate } from "@finyk/utils";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import { calcRoutinePeriodCompletion } from "@sergeant/routine-domain/period-completion";
import { calcNutritionPeriodAverages } from "@sergeant/nutrition-domain";
import { addDays, dateKeyFromDate } from "@sergeant/routine-domain";
import type { Habit, HabitSkip } from "@sergeant/routine-domain/types";
import { deviceMondayStart, toKyivISODate } from "@sergeant/shared";

// ── Date helpers ─────────────────────────────────────────────────────────────

export type Period = "week" | "month";

export interface PeriodRange {
  start: Date;
  end: Date;
}

/**
 * Device-local day key (ADR-0078) — делегат до канонічного `dateKeyFromDate`
 * з `@sergeant/routine-domain` (раніше — інлайн-копія того самого тіла).
 * `addDays` теж ре-експортується звідти — реалізації байт-еквівалентні.
 */
export function localDateKey(d: Date = new Date()): string {
  return dateKeyFromDate(d);
}

export { addDays };

/* eslint-disable sergeant-design/prefer-kyiv-time --
   Вісь днів (пн–нд, 1-ше – останнє) — календарні дати за годинником ПРИСТРОЮ
   (ADR-0078): так живуть звички, їжа й тренування. Гроші ріжуться за Києвом,
   і це робить не вісь, а те, ЯК кожен запис потрапляє на день: `aggregateSpending`
   бере київський день-ключ транзакції, а `reportWindows().money` — київське
   «сьогодні» (рішення власника 2026-10-01, f6; інакше Звіти біля опівночі
   розходились з Аналітикою Фініка, що ріже дні за Києвом). Скоуп disable-у
   обмежений блоком date-helper-ів нижче — агрегатори під ним правило
   перевіряє як завжди. */

/**
 * Тиждень: пн–нд (Kyiv-style; getDay() = 0 = неділя). Місяць: 1-ше – останнє
 * число. `offset = 0` — поточний період, `-1` — попередній, `+1` — наступний.
 *
 * `now` параметр інʼєктовний — щоб тести могли фіксувати "today" і не залежати
 * від системного часу. Дефолт — `new Date()`, як було inline у HubReports.
 */
export function getPeriodRange(
  period: Period,
  offset = 0,
  now: Date = new Date(),
): PeriodRange {
  if (period === "week") {
    // offset*7 днів — цілу кількість тижнів, тож день тижня не зсувається:
    // Monday-старт зсунутої дати збігається з тим, що раніше давала
    // `now.getDate() - mondayOffset + offset*7` напряму.
    const offsetDate = new Date(now);
    offsetDate.setDate(now.getDate() + offset * 7);
    const mon = new Date(deviceMondayStart(offsetDate));
    const sun = addDays(mon, 6);
    return { start: mon, end: sun };
  }
  const y = now.getFullYear();
  const m = now.getMonth() + offset;
  const start = new Date(y, m, 1);
  const end = new Date(y, m + 1, 0);
  return { start, end };
}

export function datesInRange(start: Date, end: Date): string[] {
  const dates: string[] = [];
  const d = new Date(start);
  while (d <= end) {
    dates.push(localDateKey(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}
/* eslint-enable sergeant-design/prefer-kyiv-time */

export interface ReportWindows {
  /** Усі дні поточного періоду: вісь графіка. */
  dates: string[];
  /** Дні поточного періоду, що вже настали (включно з сьогодні). */
  cur: string[];
  /** Дні попереднього періоду, з якими чесно порівнювати `cur`. */
  prev: string[];
  /**
   * Попередній період повністю. Лише для питання «чи є дані взагалі»:
   * порожній стан картки не має казати «ще не записано», коли записи
   * минулого тижня просто лягли на дні після сьогоднішнього.
   */
  prevAll: string[];
  /** Поточний період ще не скінчився, тож `prev` обрізано до тієї ж довжини. */
  partial: boolean;
  /**
   * Ті самі вікна для ГРОШЕЙ: «сьогодні» тут київське, а не годинник
   * телефона. Біля опівночі (або поза Києвом) воно може на день відрізнятись
   * від `cur`/`prev`, тож витрати рахуються до тієї ж доби, до якої їх
   * відносить Аналітика Фініка. Вісь `dates` спільна.
   */
  money: { cur: string[]; prev: string[]; partial: boolean };
}

/** Вікна «до сьогодні» і «стільки ж перших днів попереднього періоду». */
function windowsUpTo(
  dates: readonly string[],
  prevDates: readonly string[],
  today: string,
): { cur: string[]; prev: string[]; partial: boolean } {
  const cur = dates.filter((d) => d <= today);
  const partial = cur.length < dates.length;
  return {
    cur,
    prev: partial ? prevDates.slice(0, cur.length) : [...prevDates],
    partial,
  };
}

/**
 * Вікна для дельти «поточний проти попереднього». Незавершений період не
 * можна міряти повним попереднім: у середу тиждень має три прожиті дні, і
 * сума за них проти суми за сім давала «−33 %» при незмінному темпі, а
 * відсоток звичок ще й тягнув майбутні дні в знаменник. Тому поточний
 * рахується до сьогодні, а попередній береться за стільки ж перших днів.
 * Завершений період (offset < 0) порівнюється з попереднім повністю.
 */
export function reportWindows(
  period: Period,
  offset: number,
  now: Date = new Date(),
): ReportWindows {
  const curRange = getPeriodRange(period, offset, now);
  const prevRange = getPeriodRange(period, offset - 1, now);
  const dates = datesInRange(curRange.start, curRange.end);
  const prevDates = datesInRange(prevRange.start, prevRange.end);
  const device = windowsUpTo(dates, prevDates, localDateKey(now));
  return {
    dates,
    ...device,
    prevAll: prevDates,
    money: windowsUpTo(dates, prevDates, toKyivISODate(now)),
  };
}

// ── Per-module aggregators ───────────────────────────────────────────────────

export interface WorkoutsAggregate {
  count: number;
  daily: Record<string, number>;
}

export interface SpendingAggregate {
  total: number;
  daily: Record<string, number>;
}

export interface HabitsAggregate {
  pct: number;
  daily: Record<string, number>;
  /**
   * Канонічний знаменник періоду (сума `scheduled` по звичках, дробовий для
   * гнучких). `0` = «нічого не заплановано» («—», не 0%): наприклад, усі звички
   * гнучкі, і ціль поточного тижня ще досяжна. Немає поля — звичок нема взагалі.
   */
  scheduled?: number;
}

export interface KcalAggregate {
  total: number;
  avg: number;
  /** Дільник `avg`: дні з ккал > 0. */
  days: number;
  /** Дні, де записано хоч один прийом (калорійність може бути невідома). */
  mealDays: number;
  daily: Record<string, number>;
}

interface Workout {
  startedAt?: number;
  endedAt?: number | null;
}

/**
 * Рахує закінчені тренування (`endedAt` truthy) у заданому date-range.
 *
 * `rawWorkouts` — те саме, що `localStorage.getItem("fizruk_workouts_v1")`
 * (string чи null). Парсинг ховаємо за `parseFizrukWorkouts`, який уже
 * хендлить обидва legacy-shape-и (`[]` і `{ workouts: [] }`) та malformed JSON.
 *
 * Інваріант: коли LS-ключ існує і парситься в порожній масив, повертаємо
 * `count: 0, daily: {}` — точно як inline-логіка у HubReports. Коли LS-ключ
 * відсутній зовсім — теж `count: 0, daily: {}` (HubReports мав early-return,
 * ми його дублюємо для backward-compat snapshot-equality).
 */
export function aggregateWorkouts(
  rawWorkouts: string | null,
  dates: string[],
): WorkoutsAggregate {
  const workouts = parseFizrukWorkouts(rawWorkouts) as Workout[];
  if (!workouts.length && !rawWorkouts) return { count: 0, daily: {} };

  const dateSet = new Set(dates);
  const daily: Record<string, number> = {};
  let count = 0;
  for (const w of workouts) {
    if (!w.endedAt) continue;
    if (typeof w.startedAt !== "number") continue;
    const dk = localDateKey(new Date(w.startedAt));
    if (!dateSet.has(dk)) continue;
    count++;
    daily[dk] = (daily[dk] || 0) + 1;
  }
  return { count, daily };
}

interface FinykTx {
  id: string;
  amount: number;
  time: number;
  description?: string;
}

export interface SpendingInputs {
  txList: FinykTx[];
  excludedTxIds: string[] | Set<string>;
  txSplits: Record<string, unknown[]>;
  /** Ефективна мапа категорій і власні категорії: кредит знаходить свою категорію. */
  txCategories?: Record<string, string> | undefined;
  customCategories?: readonly unknown[] | undefined;
  /** Підтверджені повернення (`readFinykStatsContext`): знімають свою категорію за період. */
  refundCredits?: readonly RefundCredit[] | undefined;
}

/**
 * Делегує до `calcFinykSpendingByDate` (єдиний source-of-truth для
 * Фінік-агрегації — використовується також у Overview/digest). Тут лише
 * адаптуємо вхід під Hub-Reports форму (dateSet з рядкових ключів +
 * київський день-ключ як локалізатор: гроші ріжуться за Києвом, а не за
 * годинником телефона, f6 «Одна правда про витрати»).
 */
export function aggregateSpending(
  inputs: SpendingInputs,
  dates: string[],
): SpendingAggregate {
  return calcFinykSpendingByDate(inputs.txList, {
    excludedTxIds: inputs.excludedTxIds,
    txSplits: inputs.txSplits,
    txCategories: inputs.txCategories,
    customCategories: inputs.customCategories,
    refundCredits: inputs.refundCredits,
    dateSet: new Set(dates),
    localDateKeyFn: toKyivISODate,
  });
}

export interface RoutineState {
  habits?: Habit[];
  completions?: Record<string, string[]>;
  /** «Не зміг» з причиною: `habitId → dateKey → HabitSkip`, поза знаменником (канон Рутини §5, П-18 (А)). */
  skips?: Record<string, Record<string, HabitSkip>> | undefined;
}

/**
 * Рахує % виконання звичок за період плюс daily-розклад для bar-chart-у.
 *
 * AI-CONTEXT: W1-CANON-AGG стадія 4 — знаменник тепер **заплановані дні**, а
 * не «кількість звичок × кожен день». Раніше звичка «Пн/Ср/Пт», виконана 3/3,
 * показувалась як 43%: чотири дні, у які вона й не планувалась, сиділи в
 * знаменнику як провали. Тепер це 100% — та сама семантика, що в модулі
 * Звички (`completionRateForRange`) і в heatmap. Розрахунок делегований
 * канонічній `calcRoutinePeriodCompletion`, тож розсихання неможливе за
 * побудовою.
 *
 * AI-DANGER: щоб знаменник узагалі можна було порахувати, викликач мусить
 * передати **повні** звички з розкладом (`recurrence` / `weekdays` /
 * `startDate`). Зрізаний `{id, archived}` мовчки дасть щоденний розклад за
 * дефолтом `habitScheduledOnDate` і поверне старе плоске число.
 *
 * Інваріант: `state == null` → `pct: 0, daily: {}` (HubReports повертав той же
 * shape; знаменник 0 теж дає 0 без NaN).
 */
export interface HabitsAggregateOptions {
  /**
   * День «сьогодні» (`YYYY-MM-DD`), від якого пауза починає діяти —
   * заморозка минулого (ADR-0079 §2). Без нього пауза, поставлена сьогодні,
   * ретроактивно вимиває звичку з усіх минулих періодів, які показує ця
   * картка. Параметр, а не виклик годинника всередині: модуль навмисно
   * чистий, і на цьому тримаються його snapshot-тести.
   */
  pausedFrom?: string | undefined;
  /**
   * Точка оцінки для гнучких звичок («N разів на тиждень»): дні після неї не
   * рахуються, а тиждень, у якому вона лежить, оцінюється станом на неї.
   * Потрібна, коли вікно це відрізок МИНУЛОГО тижня «до того самого дня»:
   * без неї закритий тиждень оцінювався б цілком, включно з відмітками,
   * зробленими після цієї точки, і дельта проти поточного відрізка
   * порівнювала б непорівнянне. Не передано → як у домені (`pausedFrom`).
   */
  todayKey?: string | undefined;
}

/**
 * Гнучка звичка в картці хабу живе за ТИМ САМИМ правилом, що й ковзні вікна
 * Статистики (`by-attainability`, рішення власника 2026-11-30): ціль добрано —
 * тиждень виконаний; ще досяжна — не входить (людина з Пт-Сб-Нд не бачить 0%
 * до п'ятниці); недосяжна — входить фактичним `відмітки / ціль`. Попередній
 * відрізок викликач оцінює «станом на його точку» через `opts.todayKey`.
 * Дайджест і порівняння тижнів лишаються `as-closed` (їх не чіпає це правило).
 * Усе недосяжне/досяжне → `scheduled: 0`, картка показує «–».
 */
export function aggregateHabits(
  state: RoutineState | null,
  dates: string[],
  opts: HabitsAggregateOptions = {},
): HabitsAggregate {
  if (!state) return { pct: 0, daily: {} };
  // `archived` фільтруємо і тут, і в каноні. Дублювання навмисне: канон
  // зобовʼязаний бути самодостатнім, а рання втеча тримає історичний контракт
  // «нема живих звичок → `daily: {}`». Без неї bar-chart отримав би ряд
  // нульових стовпців там, де раніше не малював нічого.
  const habits = (Array.isArray(state.habits) ? state.habits : []).filter(
    (h) => h && !h.archived,
  );
  if (!habits.length) return { pct: 0, daily: {} };

  const { pct, daily, scheduled } = calcRoutinePeriodCompletion(
    habits,
    state.completions ?? {},
    dates,
    {
      ...(opts.pausedFrom === undefined ? {} : { pausedFrom: opts.pausedFrom }),
      ...(opts.todayKey === undefined ? {} : { todayKey: opts.todayKey }),
      weekInProgress: "by-attainability",
      // «Не зміг» з причиною виходить зі знаменника (канон routine.md §5,
      // рішення власника 2026-11-18, METRICS_VERSION 20; П-18 (А)): як у Статистиці
      // модуля, сітці й календарі.
      skips: state.skips ?? {},
    },
  );
  return { pct, daily, scheduled };
}

interface NutritionMeal {
  macros?: { kcal?: number };
}

interface NutritionDayLog {
  meals?: NutritionMeal[];
}

export type NutritionLog = Record<string, NutritionDayLog>;

/**
 * Сума ккал у meal-log за період. Daily-точка — сума `meal.macros.kcal` усіх
 * прийомів за день (округлюється).
 *
 * AI-CONTEXT: W1-CANON-AGG стадія 4 — `avg` тепер ділиться на **дні з ≥1
 * прийомом**, як вимагає канон `nutrition.md §5.2` («неповний день — це
 * неповні дані, а не дефіцит»). Докстрінг це й обіцяв, але код брав
 * `Object.keys(daily).length` — тобто дні, для яких **існує ключ** у лозі.
 * День із записом і порожнім `meals` (створюється, наприклад, коли юзер
 * відкрив день і нічого не додав) потрапляв у знаменник нулем і занижував
 * середнє: 1200 ккал за два дні читалось як 400, а не 600. `total` і `daily`
 * не змінились — рухається лише `avg`.
 */
export function aggregateKcal(
  log: NutritionLog | null | undefined,
  dates: string[],
): KcalAggregate {
  const safeLog: NutritionLog = log ?? {};
  const dateSet = new Set(dates);
  const daily: Record<string, number> = {};
  let total = 0;
  for (const dk of Object.keys(safeLog)) {
    if (!dateSet.has(dk)) continue;
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- `Array.isArray` уже звузив, але TS цього не бачить крізь індексний доступ
    const meals = Array.isArray(safeLog[dk]?.meals) ? safeLog[dk].meals! : [];
    const kcal = meals.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
    total += kcal;
    daily[dk] = Math.round(kcal);
  }
  // Знаменник — канонічний. Суми лишаємо власні: канон рахує лише по `dates`,
  // а `daily` тут історично покриває той самий зріз, тож числа збігаються.
  const { daysLogged, daysWithMeals } = calcNutritionPeriodAverages(
    safeLog,
    dates,
  );
  return {
    total: Math.round(total),
    avg: daysLogged > 0 ? Math.round(total / daysLogged) : 0,
    days: daysLogged,
    mealDays: daysWithMeals,
    daily,
  };
}

// ── Cross-module report aggregator ───────────────────────────────────────────

export interface ReportInputs {
  /** Raw `localStorage.getItem("fizruk_workouts_v1")` — string чи null. */
  rawFizrukWorkouts: string | null;
  /** Спред Фінік-вхідних даних. */
  finyk: SpendingInputs;
  /** Десеріалізований `safeReadLS("hub_routine_v1", null)` (або null). */
  routineState: RoutineState | null;
  /** Десеріалізований `safeReadLS("nutrition_log_v1", {})` (або null/undefined). */
  nutritionLog: NutritionLog | null | undefined;
}

export interface ReportData {
  period: { start: Date; end: Date; dates: string[] };
  workouts: { cur: WorkoutsAggregate; prev: WorkoutsAggregate };
  spending: { cur: SpendingAggregate; prev: SpendingAggregate };
  habits: { cur: HabitsAggregate; prev: HabitsAggregate };
  kcal: { cur: KcalAggregate; prev: KcalAggregate };
}

/**
 * Топ-функція HubReports: бере `period`/`offset`/`now` + усі dependencies
 * (вже прочитані з LS) і повертає cur/prev-агрегати по 4 модулях.
 *
 * Чиста: жодного `localStorage.getItem`, жодних побічних ефектів. Snapshot-
 * тести у `hubReports.aggregation.test.ts` покривають саме її через realistic
 * фікстури всіх 4 модулів одразу.
 */
export function aggregateReport(
  period: Period,
  offset: number,
  inputs: ReportInputs,
  now: Date = new Date(),
): ReportData {
  const range = getPeriodRange(period, offset, now);
  const w = reportWindows(period, offset, now);

  return {
    period: { start: range.start, end: range.end, dates: w.dates },
    workouts: {
      cur: aggregateWorkouts(inputs.rawFizrukWorkouts, w.cur),
      prev: aggregateWorkouts(inputs.rawFizrukWorkouts, w.prev),
    },
    spending: {
      cur: aggregateSpending(inputs.finyk, w.money.cur),
      prev: aggregateSpending(inputs.finyk, w.money.prev),
    },
    habits: {
      // «Сьогодні» для правила досяжності: справжній день пристрою, а не
      // останній день вікна (минулий місяць не мусить вважати свій хвіст
      // тижня «ще досяжним»). Попередній відрізок — станом на свою точку лише
      // поки поточний період іде (`w.partial`); закритий період міряється
      // справжнім «сьогодні», як cur.
      cur: aggregateHabits(inputs.routineState, w.cur, {
        todayKey: localDateKey(now),
      }),
      prev: aggregateHabits(inputs.routineState, w.prev, {
        todayKey: w.partial ? w.prev[w.prev.length - 1] : localDateKey(now),
      }),
    },
    kcal: {
      cur: aggregateKcal(inputs.nutritionLog, w.cur),
      prev: aggregateKcal(inputs.nutritionLog, w.prev),
    },
  };
}
