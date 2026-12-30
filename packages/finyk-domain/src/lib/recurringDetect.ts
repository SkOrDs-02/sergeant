/**
 * Автодетекція регулярних платежів із історії транзакцій.
 *
 * Групує транзакції за нормалізованим merchant-ключем, шукає регулярні
 * інтервали (тижневі / двотижневі / місячні / квартальні / річні) зі
 * стабільною сумою та повертає кандидатів.
 *
 * Працює в обидва боки — див. `DetectOptions.flow`:
 *   - `expense` (default) — підписки, комуналка; кандидати йдуть у
 *     `RecurringSuggestions`, де їх можна одним кліком зробити підпискою;
 *   - `income` — зарплата, оренда, стипендія; використовується гребенем
 *     місяця (`MonthOutflowComb`), щоб показати, коли гроші приходять,
 *     а не лише коли йдуть.
 *
 * Чистий модуль без залежностей від localStorage/DOM.
 * Status: Active.
 */

import { toKyivISODate } from "@sergeant/shared";
import { CURRENCY } from "../constants.js";
import {
  txAmountCurrencyCode,
  type SubscriptionPeriod,
} from "../domain/subscriptionUtils.js";

const DAY_SECONDS = 86_400;

export type RecurringCadence =
  "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";

export type RecurringConfidence = "high" | "medium" | "low";

interface CadenceSpec {
  id: RecurringCadence;
  minDays: number;
  maxDays: number;
  maxStddev: number;
}

/**
 * Діапазони інтервалів (у днях) для класифікації періоду групи транзакцій.
 * maxStddev обмежує джіттер — якщо гапи стрибають занадто сильно, група
 * не вважається регулярною.
 */
const CADENCES: readonly CadenceSpec[] = [
  { id: "weekly", minDays: 6, maxDays: 8, maxStddev: 1.5 },
  { id: "biweekly", minDays: 12, maxDays: 16, maxStddev: 2.5 },
  { id: "monthly", minDays: 25, maxDays: 35, maxStddev: 5 },
  { id: "quarterly", minDays: 85, maxDays: 95, maxStddev: 8 },
  { id: "yearly", minDays: 355, maxDays: 375, maxStddev: 15 },
];

/** Максимальний коефіцієнт варіації суми, за якого група ще вважається "стабільною". */
const MAX_AMOUNT_CV = 0.25;

/** Мінімум 2 повторення — 2 транзакції достатньо для гіпотези. */
const MIN_OCCURRENCES = 2;

/**
 * Фіксоване вікно історії для детекції, днів.
 *
 * AI-CONTEXT: до 2026-10-01 рушій їв усе, що дали на вхід, а входом був
 * `mono.transactions`: до відповіді мережі це ВСЕ SQLite-дзеркало, після —
 * лише поточний київський місяць. Кандидати зʼявлялись і зникали хвилями
 * залежно від стану завантаження, а не від даних. 120 днів покривають
 * щомісячні (3 списання) і щоквартальні (2) платежі; щорічні (355+ днів)
 * вікно відсікає — з дзеркала, яке веб тримає, їх і так не було чим ловити.
 */
export const RECURRING_LOOKBACK_DAYS = 120;

export interface RecurringTx {
  id: string;
  /** Unix seconds. */
  time: number;
  /** Monobank minor units (kopecks); negative for expenses. */
  amount: number;
  description?: string | null;
  currencyCode?: number | null;
  /** Сума в валюті операції (Monobank); разом з `amount` видає валюту рахунку. */
  operationAmount?: number | null;
  accountCurrencyCode?: unknown;
  mcc?: number | null;
}

export interface RecurringSubscription {
  id: string;
  name?: string | undefined;
  keyword?: string | undefined;
  linkedTxId?: string | null | undefined;
  currency?: string | undefined;
}

export interface RecurringCandidate {
  /** Нормалізований merchant-ключ (унікальний для групи). */
  key: string;
  /** Найкраще імʼя з транзакцій (для відображення). */
  displayName: string;
  /** Середня сума у одиницях (грн/долар), додатня. */
  avgAmount: number;
  /**
   * Спрощена валюта для старих споживачів: "USD" лише для 840, інакше "UAH".
   * Тип лишено вузьким навмисно: веб (`bankHistoryFacts.ts`) присвоює його
   * у `"UAH" | "USD"`. EUR і невідома валюта тут усе ще "UAH": точну валюту
   * читай із `currencyIso` / `currencyCode`.
   */
  currency: "UAH" | "USD";
  /**
   * ISO-код валюти РАХУНКУ останньої транзакції ("UAH", "USD", "EUR", …);
   * порожній рядок, коли валюта невідома (`currencyCode === null`).
   */
  currencyIso: string;
  /** Числовий ISO-4217 код валюти рахунку; `null` — невідомий. */
  currencyCode: number | null;
  /**
   * Періодичність підписки для `detectRareRecurring` (квартал/рік). Для
   * кандидатів `detectRecurring` поля немає (трактуй як `monthly`).
   */
  period?: SubscriptionPeriod;
  /**
   * `true` для рідкого кандидата лише з двох списань (річна підписка з
   * майже однаковою сумою і сервісним MCC). UI може не показувати такого
   * кандидата за замовчуванням; `confidence` у нього завжди `low`.
   */
  weakEvidence?: boolean;
  /** Київський місяць (1-12) останнього списання; лише для рідких. */
  billingMonth?: number;
  cadence: RecurringCadence;
  /** Середній інтервал між транзакціями у днях. */
  averageGapDays: number;
  /** День місяця для monthly cadence (із найсвіжішої транзакції). */
  billingDay: number;
  /** Кількість транзакцій у групі. */
  occurrences: number;
  confidence: RecurringConfidence;
  /** Unix seconds найсвіжішої транзакції. */
  lastTxTime: number;
  /** Очікувана дата наступної транзакції (unix seconds). */
  nextExpectedTime: number;
  /** Зразкові id (найсвіжіші перші, до 5). */
  sampleTxIds: string[];
}

export interface DetectOptions {
  /** Поточні підписки — кандидати, що збігаються, відфільтровуються. */
  subscriptions?: RecurringSubscription[];
  /** Ключі, які користувач сховав — пропускаються. */
  dismissedKeys?: readonly string[];
  /** Id транзакцій, які не брати до уваги (hiddenTxIds). */
  excludedTxIds?: readonly string[];
  /** "Тепер" у unix seconds (для тестів). Default — Date.now(). */
  nowSec?: number;
  /**
   * Максимальний вік найсвіжішої транзакції групи (днів). Група, де
   * остання транзакція старіша, ігнорується — ймовірно користувач
   * відмовився від сервісу.
   * Default: 45 днів (поріг трошки більший за місяць).
   */
  maxAgeDays?: number;
  /**
   * Скільки днів історії брати до уваги: транзакції старші за
   * `nowSec - lookbackDays` ігноруються, хоч би що передав виклик.
   * Default: {@link RECURRING_LOOKBACK_DAYS}. `Infinity` або `<= 0`
   * вимикають вікно (усе, що дали на вхід).
   */
  lookbackDays?: number;
  /**
   * Який бік грошового потоку шукати.
   *
   * AI-CONTEXT: до 2026-08-06 рушій умів лише `expense` — і не за
   * задумом, а тому що фільтр `tx.amount >= 0` стояв прямо в циклі
   * групування. Уся решта механіки (каденція, стабільність суми,
   * впевненість, `billingDay`) уже працювала на `Math.abs`, тобто до
   * знака байдужа. Тому це опція, а не друга копія рушія.
   *
   * Default `expense` — щоб жоден наявний виклик не змінив поведінки.
   */
  flow?: RecurringFlow;
}

/**
 * `expense` — регулярні витрати (підписки, комуналка).
 * `income` — регулярні надходження (зарплата, оренда, стипендія).
 */
export type RecurringFlow = "expense" | "income";

// ---------- helpers ----------

/**
 * Нормалізує description до стабільного merchant-ключа:
 * lowercase, прибирає цифри/пунктуацію/невидимі символи, ріже до 3
 * значущих слів. Достатньо для угруповання типових мерчантів Monobank.
 */
export function normalizeMerchantKey(
  description: string | null | undefined,
): string {
  if (!description) return "";
  const lowered = description.toLowerCase();
  const cleaned = lowered
    // прибрати * маскування карт / зірочки всередині: "mono*netflix"
    .replace(/\*+/g, " ")
    // прибрати цифри (номери замовлень, суми, рік)
    .replace(/[\d]+/g, " ")
    // прибрати все крім латиниці, кирилиці та пробілів
    .replace(/[^a-zа-яіїєґ\s]+/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const tokens = cleaned.split(" ").filter((t) => t.length >= 2);
  if (!tokens.length) return "";
  return tokens.slice(0, 3).join(" ");
}

function mean(xs: number[]): number {
  if (!xs.length) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function stddev(xs: number[], mu: number): number {
  if (xs.length < 2) return 0;
  let acc = 0;
  for (const x of xs) acc += (x - mu) * (x - mu);
  return Math.sqrt(acc / (xs.length - 1));
}

function detectCadence(gapsDays: number[]): {
  cadence: RecurringCadence;
  averageGapDays: number;
} | null {
  if (!gapsDays.length) return null;
  const avg = mean(gapsDays);
  const sd = stddev(gapsDays, avg);
  for (const spec of CADENCES) {
    if (avg >= spec.minDays && avg <= spec.maxDays && sd <= spec.maxStddev) {
      return { cadence: spec.id, averageGapDays: avg };
    }
  }
  return null;
}

function amountCoefficientOfVariation(amounts: number[]): number {
  if (amounts.length < 2) return 0;
  const mu = mean(amounts);
  if (mu === 0) return 0;
  return stddev(amounts, mu) / mu;
}

function toConfidence(occurrences: number): RecurringConfidence {
  if (occurrences >= 4) return "high";
  if (occurrences === 3) return "medium";
  return "low";
}

function pickDisplayName(descriptions: string[]): string {
  // Найдовша з descriptions частіше містить найбільше інформації; як
  // fallback — перший непорожній.
  let best = "";
  for (const d of descriptions) {
    if (!d) continue;
    if (d.length > best.length) best = d;
  }
  return best.trim();
}

const ISO_BY_CODE: Readonly<Record<number, string>> = {
  [CURRENCY.UAH]: "UAH",
  [CURRENCY.USD]: "USD",
  [CURRENCY.EUR]: "EUR",
  985: "PLN",
  826: "GBP",
  756: "CHF",
  203: "CZK",
};

/** Код валюти `amount` (рахунку), не валюти операції; `null` — невідома. */
function currencyCodeOfTx(tx: RecurringTx): number | null {
  return txAmountCurrencyCode({
    id: tx.id,
    amount: tx.amount,
    operationAmount: tx.operationAmount ?? undefined,
    currencyCode: tx.currencyCode ?? undefined,
    accountCurrencyCode: tx.accountCurrencyCode,
  });
}

function isoOfCode(code: number | null): string {
  return code === null ? "" : (ISO_BY_CODE[code] ?? String(code));
}

function subscriptionCoversKey(
  sub: RecurringSubscription,
  key: string,
  groupTxIds: Set<string>,
): boolean {
  if (sub.linkedTxId && groupTxIds.has(sub.linkedTxId)) return true;
  // Ключ уже нормалізований, тож keyword проходить той самий нормалізатор
  // («netflix.com» → «netflix com»).
  const kw = normalizeMerchantKey(sub.keyword);
  if (!kw) return false;
  // key — це нормалізовані, пробілами розділені токени; достатньо
  // перевірити, чи keyword підписки повністю там міститься.
  return key.includes(kw);
}

function isHistoricalPayment(tx: RecurringTx, nowSec: number): boolean {
  return (
    Number.isFinite(tx.amount) &&
    Number.isFinite(tx.time) &&
    tx.time > 0 &&
    tx.time <= nowSec
  );
}

// ---------- public API ----------

export function detectRecurring(
  transactions: readonly RecurringTx[],
  options: DetectOptions = {},
): RecurringCandidate[] {
  const {
    subscriptions = [],
    dismissedKeys = [],
    excludedTxIds = [],
    nowSec = Math.floor(Date.now() / 1000),
    maxAgeDays = 45,
    lookbackDays = RECURRING_LOOKBACK_DAYS,
    flow = "expense",
  } = options;

  if (!transactions || !transactions.length) return [];

  const excluded = new Set(excludedTxIds);
  const dismissed = new Set(dismissedKeys);
  const windowStartSec =
    Number.isFinite(lookbackDays) && lookbackDays > 0
      ? nowSec - lookbackDays * DAY_SECONDS
      : null;

  // Групування за нормалізованим merchant-ключем.
  const groups = new Map<string, RecurringTx[]>();
  // Усі id мерчанта, включно з тими, що старші за вікно: вікно обмежує лише
  // розрахунок ритму, а підписка з `linkedTxId` на давнє списання мусить і
  // далі гасити кандидата (інакше її пропонують удруге).
  const allIdsByKey = new Map<string, Set<string>>();
  for (const tx of transactions) {
    if (!tx || !isHistoricalPayment(tx, nowSec)) continue;
    // Нуль не належить жодному боку: він не витрата й не надходження.
    if (flow === "expense" ? tx.amount >= 0 : tx.amount <= 0) continue;
    if (!tx.id || excluded.has(tx.id)) continue;
    const key = normalizeMerchantKey(tx.description);
    if (!key) continue;
    if (dismissed.has(key)) continue;
    const ids = allIdsByKey.get(key);
    if (ids) ids.add(tx.id);
    else allIdsByKey.set(key, new Set([tx.id]));
    if (windowStartSec !== null && tx.time < windowStartSec) continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(tx);
    else groups.set(key, [tx]);
  }

  const candidates: RecurringCandidate[] = [];

  for (const [key, txs] of groups) {
    if (txs.length < MIN_OCCURRENCES) continue;

    // Сортуємо за часом asc для обчислення гапів.
    const sorted = [...txs].sort((a, b) => a.time - b.time);
    const gapsDays: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      // Цикл `i = 1..sorted.length-1` гарантує існування обох індексів,
      // але `noUncheckedIndexedAccess` все одно вимагає явного narrow.
      const prevTx = sorted[i - 1];
      const curTx = sorted[i];
      if (!prevTx || !curTx) continue;
      const prev = prevTx.time;
      const cur = curTx.time;
      if (cur > prev) {
        gapsDays.push((cur - prev) / DAY_SECONDS);
      }
    }
    const cadence = detectCadence(gapsDays);
    if (!cadence) continue;

    // Стабільність суми (у абсолютних копійках).
    const absAmounts = sorted.map((t) => Math.abs(t.amount));
    const cv = amountCoefficientOfVariation(absAmounts);
    if (cv > MAX_AMOUNT_CV) continue;

    // `sorted.length >= MIN_OCCURRENCES` (filter вище), але індекс-доступ
    // у TS під strict — типу `T | undefined`, тому явно narrow-имо.
    const lastTx = sorted[sorted.length - 1];
    if (!lastTx) continue;
    const lastTxTime = lastTx.time;

    // Якщо остання транзакція старіша за maxAgeDays — сервіс, імовірно,
    // більше не активний.
    const ageDays = (nowSec - lastTxTime) / DAY_SECONDS;
    if (ageDays > maxAgeDays) continue;

    // Пропустити, якщо вже є підписка, що покриває цей ключ.
    const groupIds = allIdsByKey.get(key) ?? new Set(sorted.map((t) => t.id));
    if (
      subscriptions.some((sub) => subscriptionCoversKey(sub, key, groupIds))
    ) {
      continue;
    }

    const avgAmountMinor = mean(absAmounts);
    const avgAmount = Math.round(avgAmountMinor) / 100;
    const currencyCode = currencyCodeOfTx(lastTx);
    const displayName = pickDisplayName(sorted.map((t) => t.description || ""));
    const billingDay = Number(toKyivISODate(lastTxTime * 1000).slice(8, 10));
    const nextExpectedTime = lastTxTime + cadence.averageGapDays * DAY_SECONDS;
    const sampleTxIds = [...sorted]
      .reverse()
      .slice(0, 5)
      .map((t) => t.id);

    candidates.push({
      key,
      displayName: displayName || key,
      avgAmount,
      currency: currencyCode === CURRENCY.USD ? "USD" : "UAH",
      currencyIso: isoOfCode(currencyCode),
      currencyCode,
      cadence: cadence.cadence,
      averageGapDays: Math.round(cadence.averageGapDays * 10) / 10,
      billingDay,
      occurrences: sorted.length,
      confidence: toConfidence(sorted.length),
      lastTxTime,
      nextExpectedTime: Math.round(nextExpectedTime),
      sampleTxIds,
    });
  }

  // confidence desc → avgAmount desc → recency desc.
  const confidenceRank: Record<RecurringConfidence, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };
  candidates.sort((a, b) => {
    const byConf = confidenceRank[b.confidence] - confidenceRank[a.confidence];
    if (byConf !== 0) return byConf;
    if (b.avgAmount !== a.avgAmount) return b.avgAmount - a.avgAmount;
    return b.lastTxTime - a.lastTxTime;
  });

  return candidates;
}

// ---------- рідкі платежі (квартал / рік) ----------

interface RareBand {
  period: Exclude<SubscriptionPeriod, "monthly">;
  cadence: RecurringCadence;
  minDays: number;
  maxDays: number;
  /** Скільки днів після очікуваної дати група ще вважається живою. */
  graceDays: number;
}

/** ~91±10 і ~365±20 днів між сусідніми списаннями. */
const RARE_BANDS: readonly RareBand[] = [
  {
    period: "quarterly",
    cadence: "quarterly",
    minDays: 81,
    maxDays: 101,
    graceDays: 10,
  },
  {
    period: "yearly",
    cadence: "yearly",
    minDays: 345,
    maxDays: 385,
    graceDays: 20,
  },
];

export interface DetectRareOptions extends Omit<
  DetectOptions,
  "lookbackDays" | "maxAgeDays"
> {
  /**
   * Максимальний вік найсвіжішого списання, днів. Default: верхня межа
   * періоду плюс допуск (квартал ≈ 101, рік ≈ 385).
   */
  maxAgeDays?: number;
}

/** MCC цифрових сервісів/підписок (не роздрібний магазин). */
const SERVICE_MCCS: ReadonlySet<number> = new Set([
  4899, 5735, 5815, 5816, 5817, 5818, 7372,
]);

/** Максимальне відхилення суми двох списань для «річної» пари, частка. */
const TWO_CHARGE_MAX_AMOUNT_SPREAD = 0.02;

/**
 * Скільки списань потрібно рідкому кандидату. Квартальний: ≥3. Річний: ≥3,
 * або рівно 2 з майже однаковою сумою (≤2%) і сервісним MCC обох списань;
 * інакше дві випадкові покупки в одного мерчанта через рік стали б «підпискою».
 */
function rareRunQualifies(
  period: RareBand["period"],
  run: readonly RecurringTx[],
  absAmounts: readonly number[],
): "strong" | "weak" | null {
  if (run.length >= 3) return "strong";
  if (period !== "yearly" || run.length !== 2) return null;
  const hi = Math.max(...absAmounts);
  const lo = Math.min(...absAmounts);
  if (
    hi <= 0 ||
    (hi - lo) / mean([...absAmounts]) > TWO_CHARGE_MAX_AMOUNT_SPREAD
  )
    return null;
  const service = run.every(
    (t) => typeof t.mcc === "number" && SERVICE_MCCS.has(t.mcc),
  );
  return service ? "weak" : null;
}

function bandOfGap(gapDays: number): RareBand | null {
  return (
    RARE_BANDS.find((b) => gapDays >= b.minDays && gapDays <= b.maxDays) ?? null
  );
}

/**
 * Рідкі регулярні платежі (квартальні й річні: страховка, домен, річна
 * підписка) по ВСІЙ наявній історії без вікна 120 днів: ≥3 (річні: або 2 з
 * майже однаковою сумою і сервісним MCC, `weakEvidence`) списання одного
 * мерчанта з інтервалом ~91±10 або ~365±20 днів і близькою сумою
 * (CV ≤ 25%, як у місячних).
 *
 * Береться хвіст історії мерчанта, де всі сусідні інтервали в одній смузі
 * (старіша нерегулярна історія хвіст не псує). Мерчанти, яких уже знайшов
 * `detectRecurring` з тими самими опціями, пропускаються, тож обидва списки
 * можна просто склеїти. Кандидат має `period` і `billingMonth`.
 */
export function detectRareRecurring(
  transactions: readonly RecurringTx[],
  options: DetectRareOptions = {},
): RecurringCandidate[] {
  const {
    subscriptions = [],
    dismissedKeys = [],
    excludedTxIds = [],
    nowSec = Math.floor(Date.now() / 1000),
    maxAgeDays,
    flow = "expense",
  } = options;
  if (!transactions || !transactions.length) return [];

  const excluded = new Set(excludedTxIds);
  const dismissed = new Set(dismissedKeys);
  const groups = new Map<string, RecurringTx[]>();
  for (const tx of transactions) {
    if (!tx || !isHistoricalPayment(tx, nowSec)) continue;
    if (flow === "expense" ? tx.amount >= 0 : tx.amount <= 0) continue;
    if (!tx.id || excluded.has(tx.id)) continue;
    const key = normalizeMerchantKey(tx.description);
    if (!key || dismissed.has(key)) continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(tx);
    else groups.set(key, [tx]);
  }

  const alreadyMonthly = new Set(
    detectRecurring(transactions, {
      subscriptions,
      dismissedKeys,
      excludedTxIds,
      nowSec,
      flow,
    }).map((c) => c.key),
  );
  const candidates: RecurringCandidate[] = [];

  for (const [key, txs] of groups) {
    if (txs.length < MIN_OCCURRENCES || alreadyMonthly.has(key)) continue;
    const sorted = [...txs].sort((a, b) => a.time - b.time);
    const gaps = sorted.map((t, i) =>
      i === 0 ? 0 : (t.time - (sorted[i - 1]?.time ?? 0)) / DAY_SECONDS,
    );
    const lastGap = gaps[gaps.length - 1] ?? 0;
    const band = bandOfGap(lastGap);
    if (!band) continue;
    // Хвіст: йдемо назад, поки інтервали в тій самій смузі.
    let first = sorted.length - 1;
    while (first > 0 && bandOfGap(gaps[first] ?? 0) === band) first--;
    const run = sorted.slice(first);
    if (run.length < MIN_OCCURRENCES) continue;

    const absAmounts = run.map((t) => Math.abs(t.amount));
    if (amountCoefficientOfVariation(absAmounts) > MAX_AMOUNT_CV) continue;
    const strength = rareRunQualifies(band.period, run, absAmounts);
    if (!strength) continue;

    const lastTx = run[run.length - 1];
    if (!lastTx) continue;
    const ageDays = (nowSec - lastTx.time) / DAY_SECONDS;
    if (ageDays > (maxAgeDays ?? band.maxDays + band.graceDays)) continue;

    const groupIds = new Set(sorted.map((t) => t.id));
    if (
      subscriptions.some((sub) => subscriptionCoversKey(sub, key, groupIds))
    ) {
      continue;
    }

    const runGaps = gaps.slice(first + 1);
    const averageGapDays = mean(runGaps);
    const currencyCode = currencyCodeOfTx(lastTx);
    const kyivDate = toKyivISODate(lastTx.time * 1000);
    candidates.push({
      key,
      displayName: pickDisplayName(run.map((t) => t.description || "")) || key,
      avgAmount: Math.round(mean(absAmounts)) / 100,
      currency: currencyCode === CURRENCY.USD ? "USD" : "UAH",
      currencyIso: isoOfCode(currencyCode),
      currencyCode,
      cadence: band.cadence,
      period: band.period,
      averageGapDays: Math.round(averageGapDays * 10) / 10,
      billingDay: Number(kyivDate.slice(8, 10)),
      billingMonth: Number(kyivDate.slice(5, 7)),
      occurrences: run.length,
      confidence: toConfidence(run.length),
      ...(strength === "weak" ? { weakEvidence: true } : {}),
      lastTxTime: lastTx.time,
      nextExpectedTime: Math.round(lastTx.time + averageGapDays * DAY_SECONDS),
      sampleTxIds: [...run]
        .reverse()
        .slice(0, 5)
        .map((t) => t.id),
    });
  }

  candidates.sort(
    (a, b) => b.avgAmount - a.avgAmount || b.lastTxTime - a.lastTxTime,
  );
  return candidates;
}
