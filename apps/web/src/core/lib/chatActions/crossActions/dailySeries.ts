/**
 * `get_daily_series` — вирівняні по днях ряди метрик з усіх 4 модулів +
 * пораховані КОДОМ кореляції (Pearson/Spearman) для кожної пари. Це базовий
 * примітив для «чи повʼязано X з Y»: раніше модель мусила зіставляти агрегати
 * різної форми з кількох query-тулів «в умі», що ненадійно.
 *
 * Усі читання йдуть ЛИШЕ через доменні storage-обгортки, не сирі LS-ключі
 * (Фінік — `readFinykStatsContext`, див. `loadFinykSpending`). Межа доби
 * різна за родом даних (рішення власника 2026-10-01, f6; ADR-0078): ГРОШІ
 * (витрати, доходи, алкоголь, цигарки) ріжуться за `Europe/Kyiv`
 * (`getKyivDayKey`), решта (звички, їжа, тренування, вага, самопочуття) —
 * за годинником ПРИСТРОЮ (`deviceDayKey`): саме так Рутина й Харчування
 * пишуть свої день-ключі. Вісь днів — календарні дати за годинником пристрою,
 * і «сьогодні» на ній — доба телефона. Гроші (finyk) віддаються у гривнях —
 * `getTxStatAmount` вже ділить копійки на 100.
 *
 * `buildDailySeries` та `computePairwiseCorrelations` — чисті й експортовані
 * навмисно: WP3 (кореляції у weekly digest → памʼять коуча) переюзає той самий
 * обчислювальний код замість дублювання статистики.
 */
import { calcCategorySpent } from "@sergeant/finyk-domain";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import { netSpendWithRefunds } from "@sergeant/finyk-domain/lib/refundNetSpend";
import { isWorkingSet } from "@sergeant/fizruk-domain";
import {
  foodDaySamples,
  type FoodDaySamples,
} from "@sergeant/nutrition-domain/quick-stats";
import {
  CORRELATION_MIN_N,
  CORRELATION_NOTABLE_R,
  deviceDayKey,
  formatNumberUk,
} from "@sergeant/shared";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { readHabitRate } from "./dailySeriesHabits";
import { dayMonth, netMonthlyRefunds } from "./dailySeriesRefunds";
import { isConstant, pearson, spearman } from "./dailySeriesStats";
import { getTxStatAmount } from "../../../../modules/finyk/utils";
import { readFinykStatsContext } from "../../../../modules/finyk/lib/lsStats";
import { loadNutritionLog } from "../../../../modules/nutrition/lib/nutritionStorage";
import { getCachedNutritionSqliteState } from "../../../../modules/nutrition/lib/sqliteReader";
import {
  readFizrukWorkouts,
  readFizrukDailyLog,
} from "../fizrukActions/shared";
import type { GetDailySeriesAction } from "../types";

// ─── Метрики ─────────────────────────────────────────────────────────────────

export const DAILY_SERIES_METRICS = [
  "spending",
  "income",
  "kcal",
  "protein",
  "water",
  "workout_volume",
  "workouts",
  "weight",
  "wellbeing",
  "habit_rate",
  "alcohol_spending",
  "smoking_spending",
] as const;

export type DailyMetric = (typeof DAILY_SERIES_METRICS)[number];

const METRIC_UNIT: Record<DailyMetric, string> = {
  spending: "грн",
  income: "грн",
  kcal: "ккал",
  protein: "г",
  water: "мл",
  workout_volume: "кг×повт",
  workouts: "шт",
  weight: "кг",
  wellbeing: "1-5",
  habit_rate: "%",
  alcohol_spending: "грн",
  smoking_spending: "грн",
};

// ─── Що означає ВІДСУТНІЙ запис за день ──────────────────────────────────────

/**
 * Порожня клітинка в ряді має два різні змісти, і до 2026-08-05 код їх плутав:
 * усі пропуски були `undefined`, тож кореляція рахувалась лише на днях, де
 * записано ОБИДВІ метрики. Для пари «тренування × звички» це означало вибірку
 * з самих лише днів, коли людина і тренувалась, І виконала звичку, — тобто
 * питання «чи повʼязані вони» ставилось рівно на тих днях, де відповідь уже
 * «так». Систематичне завищення, а не шум.
 *
 * - `unknown` — не виміряно. Не зʼїв 0 ккал і не важив 0 кг — просто не записав.
 *   Такий день має лишитись поза розрахунком.
 * - `zero` — справжній нуль від першого запису метрики й далі. Запис створює
 *   САМА людина всередині застосунку (тренування, відмітка звички), тож день
 *   без запису після першого — це день, коли вона цього не робила.
 * - `zero-while-planned` — справжній нуль лише в день, на який щось було
 *   заплановано. Розклад знає тільки сам читач метрики, тож ці нулі ставить
 *   він (`readHabitRate`), а `applyStructuralZeros` їх не чіпає. День без
 *   плану, на паузі чи з «не зміг» лишається поза рядом (рішення власника
 *   2026-12-26: до того вільний день рахувався як 0% звичок).
 * - `zero-while-covered` — справжній нуль, але лише в межах підтвердженого
 *   покриття. Транзакції приходять із ЗОВНІШНЬОГО дзеркала Monobank, і день без
 *   транзакції може означати як «не витрачав», так і «синк відстав». Тому нулі
 *   ставляться лише між першим і ОСТАННІМ побаченим записом — за останній
 *   підтверджений день ми нулі не вигадуємо.
 *
 * AI-DANGER: перенести метрику з `unknown` у `zero` — це змінити зміст усіх
 * кореляцій, у яких вона бере участь, і чисел на полюсах карток звʼязку
 * (середнє стає «за календарний день», а не «за день із записом»). Не роби це
 * без перечитування `crossModuleLinkData.ts` і копії в `uk.crossModuleLink.ts`.
 */
export type AbsenceMeaning =
  "unknown" | "zero" | "zero-while-planned" | "zero-while-covered";

export const ABSENCE_MEANS: Record<DailyMetric, AbsenceMeaning> = {
  spending: "zero-while-covered",
  income: "zero-while-covered",
  kcal: "unknown",
  protein: "unknown",
  water: "unknown",
  workout_volume: "zero",
  workouts: "zero",
  weight: "unknown",
  wellbeing: "unknown",
  habit_rate: "zero-while-planned",
  // Той самий зміст, що й `spending`: у покритому періоді день без покупки
  // алкоголю — справжній нуль, а не «невідомо».
  //
  // Наслідок, який варто знати: покриття рахується по САМІЙ метриці, тож
  // вікно пар з алкоголем — між першою й останньою його покупкою за 60
  // днів, а не весь період банківського синку. Для того, хто купує його
  // бодай раз на два тижні, це майже все вікно; для того, хто не купує
  // взагалі, метрика мовчить — і це правильніше, ніж константний нуль,
  // який корелював би з будь-чим.
  alcohol_spending: "zero-while-covered",
  // Те саме, що й алкоголь: у покритому періоді день без покупки цигарок -
  // справжній нуль. Вікно так само вужче за банківський синк, бо покриття
  // рахується по самій метриці; для того, хто не курить, метрика мовчить.
  smoking_spending: "zero-while-covered",
};

const DAY_MS = 86_400_000;
const DEFAULT_PERIOD_DAYS = 60;
const MAX_PERIOD_DAYS = 365;
const MAX_METRICS = 6;
/**
 * Поріг мовчання. Саме число живе у спільному пакеті
 * (`packages/shared/src/lib/correlationStandard.ts`), бо його підписує ще й
 * сервер у промпті коуча; тут лишається локальне імʼя, під яким його знає
 * решта веб-коду.
 *
 * AI-DANGER: ре-експорт стоїть у ЦЬОМУ файлі, а не в `digestCorrelations.ts`,
 * рівно тому, що `digestCorrelations` імпортує звідси
 * `computePairwiseCorrelations` - зворотний імпорт замкнув би цикл модулів.
 *
 * До 2026-09-22 тут стояло власне число 4, тобто окремий, мʼякший стандарт:
 * чат-тул заговорював на чотирьох спільних днях там, де дайджест мовчав до
 * десяти. У системний промпт при цьому лягали ОБИДВА джерела кореляцій,
 * однаково відформатовані, тож модель не мала як розрізнити, що одне з них
 * стоїть на вчетверо слабшому доказі.
 */
export const MIN_N = CORRELATION_MIN_N;
const MAX_TABLE_ROWS = 90;

// ─── Утиліти діапазону/парсингу ──────────────────────────────────────────────

function isoOrUndef(value: unknown): string | undefined {
  const s = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
}

/**
 * Inclusive `[from, to]` day-key window; explicit dates win over period.
 * Кінець за замовчуванням — сьогодні за годинником пристрою (вісь спільна для
 * грошей і решти, межу доби кожної метрики ріже її власний читач).
 */
function resolveRange(
  dateFrom: unknown,
  dateTo: unknown,
  periodDays: unknown,
): { from: string; to: string } {
  const to = isoOrUndef(dateTo) ?? deviceDayKey();
  const explicitFrom = isoOrUndef(dateFrom);
  if (explicitFrom) return { from: explicitFrom, to };
  const raw = Number(periodDays);
  const days =
    Number.isFinite(raw) && raw > 0
      ? Math.min(MAX_PERIOD_DAYS, Math.floor(raw))
      : DEFAULT_PERIOD_DAYS;
  const toMs = Date.parse(`${to}T12:00:00Z`);
  const from = getKyivDayKey(toMs - (days - 1) * DAY_MS);
  return { from, to };
}

/** Ordered inclusive list of calendar day-keys in `[from, to]` (noon-UTC step). */
function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = Date.parse(`${from}T12:00:00Z`);
  const end = Date.parse(`${to}T12:00:00Z`);
  if (!Number.isFinite(cur) || !Number.isFinite(end) || cur > end) return out;
  let guard = 0;
  while (cur <= end && guard <= MAX_PERIOD_DAYS) {
    out.push(getKyivDayKey(cur));
    cur += DAY_MS;
    guard++;
  }
  return out;
}

function addTo(map: Map<string, number>, day: string, amount: number): void {
  map.set(day, (map.get(day) ?? 0) + amount);
}

// ─── Читачі метрик → Map<dayKey, value> (лише дні з реальними даними) ─────────

/**
 * Транзакції, що рахуються у статистиці Фініка, + спліти + мапи категорій —
 * спільна основа для `readFinyk` і `readFinykCategory`.
 *
 * AI-CONTEXT (2026-10-01): до цього читач збирав всесвіт сам і виключав лише
 * приховані операції, тож внутрішні перекази, погашення боргів і операції
 * «не в статистиці» рахувались витратою — «₴ за день» у Звʼязках розходився з
 * числами Фініка, Звітів і дайджесту на тих самих даних. Спліти він брав із
 * `finyk_tx_splits`, а той LS-ключ tombstoned (чиститься на буті,
 * `lsStats.ts`): розбивка за чеком не доходила, і `alcohol_spending` рахував
 * повну суму покупки або нуль. Тепер — той самий `readFinykStatsContext`, що
 * й у решти дашбордних споживачів (excluded-set + спліти з SQLite-кешу).
 */
function loadFinykSpending(): {
  txs: Array<{ id: string; amount: number; time?: number }>;
  splits: Record<string, unknown>;
  txCategories: Record<string, string>;
  customCategories: unknown[];
  refundCredits: RefundCredit[];
} {
  const ctx = readFinykStatsContext();
  return {
    refundCredits: ctx.refundCredits,
    txs: ctx.txs.filter((t) => !ctx.excludedTxIds.has(t.id || "")),
    splits: ctx.txSplits,
    txCategories: ctx.txCategories,
    customCategories: ctx.customCategories,
  };
}

function readFinyk(sign: "spending" | "income"): Map<string, number> {
  const out = new Map<string, number>();
  // Всесвіт витрат — банк + РУЧНІ записи, як вимагає канон finyk §5
  // («банк і ручний світ рівні»). До 2026-08-07 тут читалось лише
  // Mono-дзеркало, і для тестера без Monobank метрики spending/income
  // були порожні назавжди — жодна курована пара з Фініком не могла
  // заговорити (знахідка F7 репетиції бета-прогону,
  // docs/work/specs/audits/2026-08-07-beta-rehearsal-run.md).
  const { txs, splits, refundCredits } = loadFinykSpending();
  for (const t of txs) {
    if (!t.time) continue;
    if (sign === "spending" && t.amount < 0) {
      addTo(out, getKyivDayKey(t.time * 1000), getTxStatAmount(t, splits));
    } else if (sign === "income" && t.amount > 0) {
      addTo(out, getKyivDayKey(t.time * 1000), t.amount / 100);
    }
  }
  if (sign === "spending" && refundCredits.length > 0) {
    // Повернення рахується на рівні МІСЯЦЯ й категорії (2026-11-29), а знятість
    // розкладається по днях місяця: ряд сумується в ту саму суму, що в Огляді.
    const {
      txs: all,
      splits: allSplits,
      txCategories,
      customCategories,
    } = loadFinykSpending();
    netMonthlyRefunds(
      out,
      refundCredits,
      (monthKey, credits) =>
        netSpendWithRefunds({
          transactions: all.filter(
            (t) => !!t.time && dayMonth(t.time * 1000) === monthKey,
          ),
          txSplits: allSplits,
          txCategories,
          customCategories,
          refundCredits: credits,
        }).appliedTotalMinor,
    );
  }
  return out;
}

/**
 * Денні витрати за ОДНІЄЮ категорією — новий клас метрики, що виріс із
 * чекового спліту (Silpo трек F).
 *
 * AI-CONTEXT: до чек-скану алкоголь тонув у `groceries` — одна покупка в
 * супермаркеті була неподільним рядком, і питання «чи повʼязані вечері з
 * вином і ранковим самопочуттям» не можна було поставити навіть у теорії.
 * Спліт за чеком розділив рядок на категорії, а калібрування 2026-08-25
 * (§4 спеки) завело `alcohol` окремою категорією — тобто дані для такої
 * пари вже накопичуються, просто ніхто їх не читав.
 *
 * `calcCategorySpent` рахує суму за категорією рівно так само, як екран
 * категорій Фініка: спліт має пріоритет над категорією транзакції. Тому
 * тут не власна арифметика, а той самий примітив — інакше картка зв'язку
 * і розбивка витрат розійшлись би в числах на тих самих даних.
 */
function readFinykCategory(categoryId: string): Map<string, number> {
  const out = new Map<string, number>();
  const { txs, splits, txCategories, customCategories, refundCredits } =
    loadFinykSpending();

  // Групуємо по днях, а суму за категорією рахує `calcCategorySpent` —
  // їй байдуже, скільки транзакцій у масиві.
  const byDay = new Map<string, typeof txs>();
  for (const t of txs) {
    if (!t.time || t.amount >= 0) continue;
    const day = getKyivDayKey(t.time * 1000);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(t);
    else byDay.set(day, [t]);
  }

  for (const [day, dayTxs] of byDay) {
    const spent = calcCategorySpent(
      dayTxs as never,
      categoryId,
      txCategories,
      splits,
      customCategories,
    );
    if (spent > 0) out.set(day, spent);
  }
  // Повернення цієї категорії: місяць і категорія, не день (2026-11-29).
  const catCredits = refundCredits.filter((c) => c.categoryId === categoryId);
  if (catCredits.length > 0) {
    netMonthlyRefunds(out, catCredits, (monthKey, credits) => {
      const monthTxs = txs.filter(
        (t) => !!t.time && t.amount < 0 && dayMonth(t.time * 1000) === monthKey,
      );
      const spentMinor = Math.round(
        calcCategorySpent(
          monthTxs as never,
          categoryId,
          txCategories,
          splits,
          customCategories,
        ) * 100,
      );
      const creditMinor = credits.reduce((n, c) => n + c.amountMinor, 0);
      return Math.min(spentMinor, creditMinor);
    });
  }
  return out;
}

function readNutritionMacro(macro: "kcal" | "protein"): Map<string, number> {
  return nutritionMacroReadings(loadNutritionLog(), macro);
}

/**
 * Денні суми макросу з уже прочитаного логу. Окремо від читання, щоб момент
 * запису їжі міг порахувати ряд «після» з нового логу: у сховище запис
 * доїжджає асинхронно, а момент показується одразу.
 */
export function nutritionMacroReadings(
  log: ReturnType<typeof loadNutritionLog>,
  macro: "kcal" | "protein",
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [day, data] of Object.entries(log)) {
    const meals = data?.meals ?? [];
    let sum = 0;
    for (const m of meals) {
      sum +=
        macro === "kcal" ? (m?.macros?.kcal ?? 0) : (m?.macros?.protein_g ?? 0);
    }
    if (sum > 0) out.set(day, sum);
  }
  return out;
}

function readWater(): Map<string, number> {
  const out = new Map<string, number>();
  const waterLog = getCachedNutritionSqliteState().waterLog;
  for (const [day, ml] of Object.entries(waterLog)) {
    if (typeof ml === "number" && ml > 0) out.set(day, ml);
  }
  return out;
}

function readFizrukWorkoutMetric(
  kind: "workout_volume" | "workouts",
): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of readFizrukWorkouts()) {
    if (!w.endedAt || !w.startedAt) continue;
    // Тренування — особиста подія: доба пристрою, не київська (ADR-0078).
    const day = deviceDayKey(new Date(w.startedAt));
    if (kind === "workouts") {
      addTo(out, day, 1);
    } else {
      const volume = (w.items ?? []).reduce(
        (s, item) =>
          s +
          (item.sets ?? []).reduce(
            // Незроблений рядок плану й розминка поза обʼємом (Фз-3 (в)).
            (ss, set) =>
              isWorkingSet(set)
                ? ss + (set.weightKg ?? 0) * (set.reps ?? 0)
                : ss,
            0,
          ),
        0,
      );
      if (volume > 0) addTo(out, day, volume);
    }
  }
  return out;
}

function readFizrukDaily(kind: "weight" | "wellbeing"): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of readFizrukDailyLog()) {
    if (!e.at) continue;
    // Вага й самопочуття — запис про себе: доба пристрою (ADR-0078).
    const day = deviceDayKey(new Date(e.at));
    const value =
      kind === "weight" ? e.weightKg : (e.moodScore ?? e.mood ?? null);
    if (typeof value === "number" && Number.isFinite(value))
      out.set(day, value);
  }
  return out;
}

function readMetric(
  metric: DailyMetric,
  days: readonly string[],
  habitId?: string,
): Map<string, number> {
  switch (metric) {
    case "spending":
      return readFinyk("spending");
    case "income":
      return readFinyk("income");
    case "kcal":
      return readNutritionMacro("kcal");
    case "protein":
      return readNutritionMacro("protein");
    case "water":
      return readWater();
    case "workout_volume":
      return readFizrukWorkoutMetric("workout_volume");
    case "workouts":
      return readFizrukWorkoutMetric("workouts");
    case "weight":
      return readFizrukDaily("weight");
    case "wellbeing":
      return readFizrukDaily("wellbeing");
    case "habit_rate":
      return readHabitRate(days, habitId);
    case "alcohol_spending":
      return readFinykCategory("alcohol");
    case "smoking_spending":
      return readFinykCategory("smoking");
  }
}

// ─── Побудова вирівняних рядів ───────────────────────────────────────────────

export interface DailySeries {
  from: string;
  to: string;
  days: string[];
  /** Значення по днях (`undefined` = день не виміряно; `0` може бути як записом, так і структурним нулем — див. `ABSENCE_MEANS`). */
  raw: Record<string, (number | undefined)[]>;
  /**
   * Вибірки днів, якими перевіряється кожна пара з калоріями чи білком
   * (`PairCorrelation.checks`). Числа на екрані беруться з `raw`.
   */
  foodDays?: FoodDaySamples;
  metrics: DailyMetric[];
}

/**
 * Проставляє СТРУКТУРНІ нулі — дні, коли метрика справді дорівнює нулю, а не
 * дні, коли її не виміряли (`ABSENCE_MEANS`). Межі покриття беруться з ПОВНОЇ
 * історії метрики, а не з вікна: якщо витрати пишуться пів року, то всі 60 днів
 * вікна всередині покриття, і нуль там — вимірювання, а не здогад. І навпаки,
 * до першого запису модуля нулів не буває — там просто ще нічого не було.
 *
 * `col` мутується на місці: викликається рівно один раз, одразу після
 * заповнення стовпця, поки він ще нічий.
 */
function applyStructuralZeros(
  col: (number | undefined)[],
  days: string[],
  readings: Map<string, number>,
  meaning: AbsenceMeaning,
): void {
  if (meaning !== "zero" && meaning !== "zero-while-covered") return;
  if (readings.size === 0) return;
  // Ключі дня — `YYYY-MM-DD`, тож лексикографічне порівняння = хронологічне.
  let first: string | undefined;
  let last: string | undefined;
  for (const day of readings.keys()) {
    if (first === undefined || day < first) first = day;
    if (last === undefined || day > last) last = day;
  }
  if (first === undefined || last === undefined) return;
  for (let i = 0; i < col.length; i += 1) {
    if (col[i] !== undefined) continue;
    const day = days[i];
    if (day === undefined || day < first) continue;
    if (meaning === "zero-while-covered" && day > last) continue;
    col[i] = 0;
  }
}

/**
 * Будує вирівняну по днях таблицю. `raw[metric][i]` = значення на `days[i]`,
 * `0` для дня без запису там, де відсутність означає справжній нуль
 * (`ABSENCE_MEANS`), або `undefined`, якщо день просто не виміряний.
 *
 * Кореляції рахуються на `undefined`-aware основі (див.
 * `computePairwiseCorrelations`), тому `fill` у `formatDailySeries` впливає
 * лише на вигляд таблиці, не на статистику. Структурні нулі — навпаки: вони
 * входять У статистику, бо це виміряні значення.
 */
export function buildDailySeries(
  metrics: DailyMetric[],
  opts: { from: string; to: string; habitId?: string },
): DailySeries {
  const days = dayRange(opts.from, opts.to);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const raw: Record<string, (number | undefined)[]> = {};
  for (const metric of metrics) {
    const col: (number | undefined)[] = new Array(days.length).fill(undefined);
    const readings = readMetric(metric, days, opts.habitId);
    for (const [day, value] of readings) {
      const i = dayIndex.get(day);
      if (i !== undefined) col[i] = value;
    }
    applyStructuralZeros(col, days, readings, ABSENCE_MEANS[metric]);
    raw[metric] = col;
  }
  return {
    from: opts.from,
    to: opts.to,
    days,
    raw,
    metrics,
    ...(metrics.some(isFoodMetric)
      ? { foodDays: foodDaySamples(loadNutritionLog(), days) }
      : {}),
  };
}

/** Калорії й білок: повнота їхніх записів невідома. */
function isFoodMetric(metric: DailyMetric): boolean {
  return metric === "kcal" || metric === "protein";
}

function columnFrom(
  days: readonly string[],
  readings: Map<string, number>,
): (number | undefined)[] {
  return days.map((day) => readings.get(day));
}

/**
 * Той самий ряд зі стовпцями їжі, перерахованими з даного логу. Результат не
 * відрізнити від ряду, побудованого з нових даних із нуля.
 */
export function withNutritionLog(
  series: DailySeries,
  log: ReturnType<typeof loadNutritionLog>,
): DailySeries {
  const raw = { ...series.raw };
  for (const metric of ["kcal", "protein"] as const) {
    if (!(metric in raw)) continue;
    raw[metric] = columnFrom(series.days, nutritionMacroReadings(log, metric));
  }
  return { ...series, raw, foodDays: foodDaySamples(log, series.days) };
}

// ─── Кореляції ───────────────────────────────────────────────────────────────

export interface PairCorrelation {
  a: DailyMetric;
  b: DailyMetric;
  n: number;
  /** `NaN`, коли хоч одна величина стала: тоді звʼязок не визначений. */
  pearson: number;
  spearman: number;
  /** Метрики, що на всіх спільних днях мали одне й те саме значення. */
  constant: DailyMetric[];
  /**
   * Та сама пара на вужчих вибірках днів (`FoodDaySamples`). Порожньо, коли
   * в парі немає калорій чи білка: повноту решти записів перевіряти нічим.
   */
  checks: { n: number; pearson: number }[];
}

/**
 * Скільки спільних днів із трьома типами прийомів потрібно, щоб третя
 * перевірка мала голос. Менша вибірка випадково розходиться з рештою.
 */
const MIN_COMPLETE_SHARED_DAYS = 20;

/**
 * Чи всі перевірки кажуть те саме: або звʼязок помітний усюди з одним
 * знаком, або ніде. Інакше результат залежить від того, які дні взяти.
 */
export function pairHolds(c: PairCorrelation): boolean {
  const verdict = ({ n, pearson: r }: { n: number; pearson: number }) => {
    if (n < MIN_N || !Number.isFinite(r)) return NaN;
    return Math.abs(r) < CORRELATION_NOTABLE_R ? 0 : Math.sign(r);
  };
  return c.checks.every((check) => verdict(check) === verdict(c));
}

function sharedValues(
  series: DailySeries,
  a: DailyMetric,
  b: DailyMetric,
  only?: ReadonlySet<string>,
): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  series.days.forEach((day, k) => {
    const va = series.raw[a]?.[k];
    const vb = series.raw[b]?.[k];
    if (va === undefined || vb === undefined) return;
    if (only && !only.has(day)) return;
    xs.push(va);
    ys.push(vb);
  });
  return { xs, ys };
}

function foodChecks(
  series: DailySeries,
  a: DailyMetric,
  b: DailyMetric,
): PairCorrelation["checks"] {
  const { foodDays } = series;
  if (!foodDays || !(isFoodMetric(a) || isFoodMetric(b))) return [];
  const check = (only: ReadonlySet<string>) => {
    const { xs, ys } = sharedValues(series, a, b, only);
    const flat = isConstant(xs) || isConstant(ys);
    return { n: xs.length, pearson: flat ? NaN : pearson(xs, ys) };
  };
  const complete = check(foodDays.complete);
  return [
    check(foodDays.withoutLow),
    ...(complete.n >= MIN_COMPLETE_SHARED_DAYS ? [complete] : []),
  ];
}

/**
 * Для кожної пари метрик рахує Pearson + Spearman на днях, де ОБИДВІ метрики
 * мають реальне значення (pairwise-complete). Пари з < `MIN_N`
 * спільних точок пропускаються — на малій вибірці кореляція шумова.
 */
export function computePairwiseCorrelations(
  series: DailySeries,
): PairCorrelation[] {
  const out: PairCorrelation[] = [];
  const { metrics } = series;
  for (let i = 0; i < metrics.length; i++) {
    for (let j = i + 1; j < metrics.length; j++) {
      const a = metrics[i] as DailyMetric;
      const b = metrics[j] as DailyMetric;
      const { xs, ys } = sharedValues(series, a, b);
      if (xs.length < MIN_N) continue;
      const constant: DailyMetric[] = [];
      if (isConstant(xs)) constant.push(a);
      if (isConstant(ys)) constant.push(b);
      // Не покладаємось на нульовий знаменник: сума дробів дає середнє з
      // похибкою, і стала величина отримала б випадковий `r`.
      const defined = constant.length === 0;
      out.push({
        a,
        b,
        n: xs.length,
        pearson: defined ? pearson(xs, ys) : NaN,
        spearman: defined ? spearman(xs, ys) : NaN,
        constant,
        checks: foodChecks(series, a, b),
      });
    }
  }
  return out;
}

// ─── Форматування ────────────────────────────────────────────────────────────

function strength(r: number): string {
  const abs = Math.abs(r);
  const dir = r > 0 ? "прямий" : "зворотній";
  if (abs >= 0.7) return `сильний ${dir}`;
  if (abs >= 0.4) return `помірний ${dir}`;
  if (abs >= 0.2) return `слабкий ${dir}`;
  return "майже відсутній";
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function summariseMetric(
  metric: DailyMetric,
  col: (number | undefined)[],
): string {
  const present = col.filter((v): v is number => v !== undefined);
  if (present.length === 0) return `${metric}: немає даних`;
  const mean = present.reduce((a, b) => a + b, 0) / present.length;
  const mid = Math.floor(present.length / 2);
  let trend = "";
  // Для їжі стрілки немає: вона може показувати зміну повноти журналу.
  if (present.length >= 4 && !isFoodMetric(metric)) {
    const firstHalf = present.slice(0, mid);
    const secondHalf = present.slice(mid);
    const a = firstHalf.reduce((s, v) => s + v, 0) / firstHalf.length;
    const b = secondHalf.reduce((s, v) => s + v, 0) / secondHalf.length;
    trend = b > a ? " ↑" : b < a ? " ↓" : " →";
  }
  return `${metric}: середнє ${formatNumberUk(mean, { maximumFractionDigits: 1 })} ${METRIC_UNIT[metric]} (${present.length} дн)${trend}`;
}

export function formatDailySeries(
  series: DailySeries,
  correlations: PairCorrelation[],
  fill: "zero" | "null",
): string {
  const { days, metrics, raw } = series;
  const lines: string[] = [
    `Ряди метрик ${series.from} – ${series.to} (${days.length} днів; одиниці: ${metrics
      .map((m) => `${m}=${METRIC_UNIT[m]}`)
      .join(", ")})`,
  ];

  // Кореляції — найважливіше, тому першими.
  if (metrics.length >= 2) {
    if (correlations.length === 0) {
      lines.push(
        `Кореляції: недостатньо спільних днів (потрібно ≥${MIN_N} з обома метриками).`,
      );
    } else {
      // Джерело й поріг називаються В САМОМУ тексті блоку навмисно
      // (спека `link-evidence-standard.md`): у системний промпт потрапляють
      // ДВА однаково відформатованих джерела кореляцій - цей живий
      // розрахунок і гейтнутий блок із памʼяті коуча. Без підпису модель не
      // мала як їх розрізнити й зважити.
      lines.push(
        `Кореляції (джерело: розрахунок цього тула просто зараз; поріг: n ≥ ${MIN_N} спільних днів, Pearson r):`,
      );
      for (const c of correlations) {
        if (c.constant.length > 0) {
          lines.push(
            `  ${c.a} ↔ ${c.b}: звʼязок оцінити не можна, n=${c.n}: ${c.constant.join(" і ")} без змін на всіх спільних днях`,
          );
          continue;
        }
        if (!pairHolds(c)) {
          lines.push(
            `  ${c.a} ↔ ${c.b}: звʼязок оцінити не можна, n=${c.n}: без днів, де записано мало калорій чи менше трьох типів прийомів, виходить інакше`,
          );
          continue;
        }
        lines.push(
          `  ${c.a} ↔ ${c.b}: r=${c.pearson.toFixed(2)} (Spearman ${c.spearman.toFixed(2)}, n=${c.n}): ${strength(c.pearson)}`,
        );
      }
    }
  }

  if (metrics.some(isFoodMetric)) {
    lines.push(
      "kcal і protein показують записане, про зʼїдене з них не суди: журнал може бути неповним. Кореляції з ними перевірено ще й без днів, де записано мало; порожня клітинка означає, що калорій чи білка того дня не записано.",
    );
  }

  // Підсумки по метриці.
  lines.push("Підсумки:");
  for (const m of metrics) lines.push(`  ${summariseMetric(m, raw[m] ?? [])}`);

  // Таблиця (fill-застосована), обрізана до останніх MAX_TABLE_ROWS днів.
  const start = Math.max(0, days.length - MAX_TABLE_ROWS);
  const shownDays = days.slice(start);
  if (start > 0) {
    lines.push(`Таблиця (останні ${shownDays.length} з ${days.length} днів):`);
  } else {
    lines.push("Таблиця:");
  }
  lines.push(`day,${metrics.join(",")}`);
  for (let i = start; i < days.length; i++) {
    const cells = metrics.map((m) => {
      const v = (raw[m] ?? [])[i];
      if (v === undefined) {
        // Дня без запису їжі нулем не показуємо: людина не голодувала,
        // просто не записала (nutrition §5.2).
        return fill === "zero" && !isFoodMetric(m) ? "0" : "";
      }
      return fmt(v);
    });
    lines.push(`${days[i]},${cells.join(",")}`);
  }

  return lines.join("\n");
}

// ─── Екзекутор ───────────────────────────────────────────────────────────────

function parseMetrics(input: unknown): DailyMetric[] {
  const arr = Array.isArray(input) ? input : [];
  const seen = new Set<DailyMetric>();
  for (const raw of arr) {
    const m = String(raw).trim() as DailyMetric;
    if ((DAILY_SERIES_METRICS as readonly string[]).includes(m)) seen.add(m);
    if (seen.size >= MAX_METRICS) break;
  }
  return [...seen];
}

export function getDailySeries(action: GetDailySeriesAction): string {
  const input = action.input || { metrics: [] };
  const metrics = parseMetrics(input.metrics);
  if (metrics.length === 0) {
    return `Вкажи 1-${MAX_METRICS} метрик зі списку: ${DAILY_SERIES_METRICS.join(", ")}.`;
  }
  const { from, to } = resolveRange(
    input.date_from,
    input.date_to,
    (input as { period_days?: number | string }).period_days,
  );
  const habitId =
    typeof input.habit_id === "string" && input.habit_id.trim()
      ? input.habit_id.trim()
      : undefined;
  const fill: "zero" | "null" = input.fill === "null" ? "null" : "zero";

  const series = buildDailySeries(metrics, {
    from,
    to,
    ...(habitId ? { habitId } : {}),
  });
  const correlations = computePairwiseCorrelations(series);
  return formatDailySeries(series, correlations, fill);
}
