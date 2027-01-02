// Rule-based персоналізація Фініка.
//
// Чисті селектори (без React / localStorage / window) над уже завантаженими
// банківськими транзакціями та manual-витратами. Використовуються у quick add,
// dashboard та рекомендаціях, щоб показувати найрелевантніші категорії
// і мерчантів «за звичкою» користувача.
//
// Склад "частотності" — прості правила:
//  - вікно спостереження (дефолт 60 днів);
//  - пріоритет: count → total → lastUsedTs;
//  - для мерчантів додатково зберігаємо найчастішу категорію
//    (щоб quick add міг підставити її автоматично).
// Без ML, без ваг на зразок TF-IDF — тільки підрахунки + сортування.
import type { ManualExpenseFx } from "./manualExpenseFx.js";
import {
  getCategory,
  getExpenseCategoryForTransaction,
  txTimeMs,
} from "../utils";
import { MANUAL_EXPENSE_TAXONOMY } from "../lib/manualTaxonomy.js";
import { INTERNAL_TRANSFER_ID } from "../constants";
import { foldApostrophes } from "@sergeant/shared";
import {
  manualExpenseTransactionId,
  resolveManualExpenseKind,
} from "./transactions.js";
import type { Category, Transaction } from "./types";

/** Manual-витрата як зберігається у localStorage (`finyk_manual_expenses_v1`). */
export interface ManualExpense {
  id: string;
  date: string;
  description?: string;
  amount: number;
  category?: string;
  /** Відсутнє поле = `"expense"` — старі записи валідні без міграції даних. */
  kind?: "expense" | "income";
  /** `"cash"` = «Готівка на руках»; відсутнє поле = «Без рахунку» (Р3). */
  account?: "cash";
  /** Валюта запису; `amount` тоді вже гривневий еквівалент. */
  fx?: ManualExpenseFx;
}

export interface FrequentCategory {
  /** Canonical id (food/transport/…), custom cat id, або підпис manual-категорії. */
  id: string;
  /** Читабельна мітка для UI. */
  label: string;
  /** Скільки разів використано у вікні. */
  count: number;
  /** Сума витрат у вікні, UAH. */
  total: number;
  /** Останнє використання, ms epoch. */
  lastUsedTs: number;
  /** Підпис manual-категорії як його вводить користувач (якщо є). */
  manualLabel?: string | undefined;
}

export interface FrequentMerchant {
  /** Відображувана назва (перша зустрінута форма). */
  name: string;
  /** Нормалізований ключ для групування. */
  key: string;
  count: number;
  total: number;
  lastUsedTs: number;
  /** Найчастіша категорія для цього мерчанта (для prefill у quick add). */
  suggestedCategoryId?: string | undefined;
  /** Manual-label, який у ManualExpenseSheet відповідає `suggestedCategoryId`. */
  suggestedManualCategory?: string | undefined;
}

export interface PersonalizationOptions {
  /** Скільки днів дивитись назад. 0/негативні = весь час. */
  windowDays?: number | undefined;
  /** Максимум елементів у результаті. */
  limit?: number | undefined;
  /** Користувацькі категорії (для резолву id → label). */
  customCategories?: Category[] | undefined;
  /** Довідкова «поточна» дата — корисно у тестах. */
  now?: Date | undefined;
  /** Id транзакцій, які треба ігнорувати (excludedTxIds / transfers). */
  excludedTxIds?: Set<string> | Iterable<string> | undefined;
  /** Оверрайди категорій з finyk_tx_cats. */
  txCategories?: Record<string, string | undefined> | undefined;
}

// Мапа manual-підписів (як у ManualExpenseSheet) на canonical id з MCC_CATEGORIES.
// Якщо користувач вводить щось інше (custom manual-категорія) — зберігаємо
// «як є» і використовуємо сам підпис як id.
const MANUAL_CATEGORY_ID_MAP: Record<string, string> = {
  їжа: "food",
  продукти: "food",
  "кафе та ресторани": "restaurant",
  кафе: "restaurant",
  транспорт: "transport",
  підписки: "subscriptions",
  розваги: "entertainment",
  здоровʼя: "health",
  здоров: "health",
  одяг: "shopping",
  покупки: "shopping",
  комунальні: "utilities",
  техніка: "shopping",
  спорт: "sport",
  краса: "beauty",
  подорожі: "travel",
  навчання: "education",
  інше: "other",
};

// Зворотний пошук: canonical id → category slug used by ManualExpenseSheet.
// Values are Era 3 slugs (F5b, 2026-05). ManualExpenseSheet's upgradeCategory()
// accepts any era, so old callers that already pass the result through
// upgradeCategory() are unaffected.
export const CANONICAL_TO_MANUAL_LABEL: Record<string, string> = {
  food: "food",
  restaurant: "cafe",
  transport: "transport",
  entertainment: "entertainment",
  health: "health",
  shopping: "shopping",
  utilities: "utilities",
  subscriptions: "subscriptions",
  sport: "entertainment",
  beauty: "shopping",
  travel: "travel",
  education: "education",
  telecom: "telecom",
  home: "home",
  pets: "pets",
  gifts: "gifts",
  ai: "ai",
  delivery: "delivery",
  p2p_transfer: "p2p_transfer",
  other: "other",
};

// manualLabel stored in FrequentCategory may be Era 1 (bare UA), Era 2
// (emoji-prefixed), or Era 3 (slug). Strip leading non-letter / non-digit
// runs before lookup so map keys stay stable across all eras.
function stripLeadingSymbols(str: string): string {
  let i = 0;
  // `str[i]` під strict noUncheckedIndexedAccess — `string | undefined`,
  // але цикл уже обмежений `i < str.length`, тож non-null-assert безпечний.
  while (i < str.length && !/[\p{L}\p{N}]/u.test(str[i]!)) i++;
  return str.slice(i);
}

function normalizeManualLabel(label: string | undefined | null): string {
  // AI-DANGER: згортання апострофа тут ОБОВʼЯЗКОВЕ (канон §1.10). Ключі
  // мапи нижче канонічні (`ʼ`), а підписи категорій у сховищі
  // користувача писали попередні версії застосунку через ASCII `'` — і
  // переписати їх ми не можемо. Без згортання «Здоров'я» зі старих даних
  // перестане резолвитись у `health`, а це тихо розсипає категоризацію
  // наявних витрат: ліміт на здоровʼя перестане їх бачити.
  return foldApostrophes(
    stripLeadingSymbols((label || "").trim())
      .trim()
      .toLocaleLowerCase("uk-UA"),
  );
}

/**
 * Era 3 (слаг) → canonical id. `MANUAL_CATEGORY_ID_MAP` вище знає лише
 * УКРАЇНСЬКІ підписи Ер 1–2, тож слаги крізь нього проходили як є — і
 * `groceries`, `cafe`, `tech` осідали окремими «категоріями», яких
 * немає в MCC-каталозі. Наслідок: ліміт, поставлений на «Кафе та
 * ресторани» (`restaurant`), не бачив ручних витрат зі слагом `cafe`, а
 * рекомендації рахували продукти й їжу як дві різні звички. Кольори ці
 * самі три слаги вже зводили до канонічної категорії з 2026-08-12 —
 * тепер так само робить і агрегація. Джерело обох — `manualTaxonomy.ts`.
 */
const SLUG_TO_CANONICAL_ID: Record<string, string> = Object.fromEntries(
  MANUAL_EXPENSE_TAXONOMY.map((d) => [d.id, d.aggregateId ?? d.canonicalId]),
);

/** Підпис manual-категорії → canonical id або сам підпис (для custom). */
export function manualCategoryToCanonicalId(
  label: string | undefined,
  date?: string | Date,
): string {
  const norm = normalizeManualLabel(label);
  if (!norm) return "other";
  const id = SLUG_TO_CANONICAL_ID[norm] || MANUAL_CATEGORY_ID_MAP[norm] || norm;
  if (id === "tech" && date) {
    const timestamp = new Date(date).getTime();
    if (
      Number.isFinite(timestamp) &&
      timestamp < Date.parse("2026-08-31T21:00:00.000Z")
    )
      return "shopping";
  }
  return id;
}

function toTimestampMs(tx: Transaction): number {
  if (!tx || !tx.time) return 0;
  const ms = txTimeMs(tx.time);
  return Number.isFinite(ms) ? ms : 0;
}

function toManualTs(me: ManualExpense): number {
  const ts = new Date(me.date).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

function getManualExpenseAmount(
  entry: ManualExpense,
  excluded: ReadonlySet<string>,
): number | undefined {
  if (
    excluded.has(manualExpenseTransactionId(entry.id)) ||
    resolveManualExpenseKind(entry) === "income"
  )
    return undefined;
  const amount = Math.abs(Number(entry.amount));
  return Number.isFinite(amount) ? amount : undefined;
}

function buildWindowFilter(
  now: Date,
  windowDays: number | undefined,
): (ts: number) => boolean {
  if (!windowDays || windowDays <= 0) return () => true;
  const cutoff = now.getTime() - windowDays * 86_400_000;
  return (ts) => ts >= cutoff;
}

function toExcludedSet(
  excluded: PersonalizationOptions["excludedTxIds"],
): Set<string> {
  if (excluded instanceof Set) return excluded;
  return new Set<string>(excluded || []);
}

function resolveCategoryLabel(
  id: string,
  customCategories: Category[],
  fallback: string,
): string {
  // Канонічні MCC-категорії: повертаємо їх label (з емодзі).
  // Ми не імпортуємо MCC_CATEGORIES безпосередньо — resolveExpenseCategoryMeta
  // робить те саме, але вже тягне shared/utils. Щоб не ускладнювати типізацію,
  // викликаємо getCategory з "порожнім" описом і overrideId.
  const meta = getCategory("", 0, id, customCategories);
  return meta?.id === id ? meta.label : fallback;
}

/**
 * Топ категорій користувача (банк + manual) за лічильником використання
 * у вікні `windowDays` днів.
 */
export function getFrequentCategories(
  transactions: readonly Transaction[] | null | undefined,
  manualExpenses: readonly ManualExpense[] | null | undefined,
  opts: PersonalizationOptions = {},
): FrequentCategory[] {
  const {
    windowDays = 60,
    limit = 8,
    customCategories = [],
    now = new Date(),
    excludedTxIds,
    txCategories = {},
  } = opts;
  const inWindow = buildWindowFilter(now, windowDays);
  const excluded = toExcludedSet(excludedTxIds);

  const byId = new Map<string, FrequentCategory>();

  const add = (
    id: string,
    label: string,
    amount: number,
    ts: number,
    manualLabel?: string,
  ) => {
    if (!id) return;
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, {
        id,
        label,
        count: 1,
        total: amount,
        lastUsedTs: ts,
        manualLabel,
      });
      return;
    }
    prev.count += 1;
    prev.total += amount;
    if (ts > prev.lastUsedTs) prev.lastUsedTs = ts;
    if (!prev.manualLabel && manualLabel) prev.manualLabel = manualLabel;
  };

  const txList = Array.isArray(transactions) ? transactions : [];
  for (const tx of txList) {
    if (!tx || excluded.has(tx.id)) continue;
    // Враховуємо лише витрати — для цілей «quick add» та рекомендацій.
    if (!Number.isFinite(tx.amount) || tx.amount >= 0) continue;
    const ts = toTimestampMs(tx);
    if (!inWindow(ts)) continue;
    const overrideId = txCategories[tx.id];
    const cat = getExpenseCategoryForTransaction(
      tx,
      overrideId,
      customCategories,
    );
    if (!cat || cat.id === INTERNAL_TRANSFER_ID) continue;
    add(cat.id, cat.label, Math.abs(tx.amount / 100), ts);
  }

  const manualList = Array.isArray(manualExpenses) ? manualExpenses : [];
  for (const me of manualList) {
    if (!me) continue;
    const amount = getManualExpenseAmount(me, excluded);
    if (amount === undefined) continue;
    const ts = toManualTs(me);
    if (!inWindow(ts)) continue;
    const canonicalId = manualCategoryToCanonicalId(me.category, me.date);
    if (canonicalId === INTERNAL_TRANSFER_ID) continue;
    const label = resolveCategoryLabel(
      canonicalId,
      customCategories,
      me.category || canonicalId,
    );
    add(canonicalId, label, amount, ts, me.category);
  }

  const arr = Array.from(byId.values());
  arr.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.total !== a.total) return b.total - a.total;
    return b.lastUsedTs - a.lastUsedTs;
  });
  return arr.slice(0, limit);
}

function merchantKey(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLocaleLowerCase("uk-UA");
}

/**
 * Частотний топ мерчантів (банк + manual-витрати) за вікном `windowDays`.
 */
export function getFrequentMerchants(
  transactions: readonly Transaction[] | null | undefined,
  manualExpenses: readonly ManualExpense[] | null | undefined,
  opts: PersonalizationOptions = {},
): FrequentMerchant[] {
  const {
    windowDays = 60,
    limit = 5,
    customCategories = [],
    now = new Date(),
    excludedTxIds,
    txCategories = {},
  } = opts;
  const inWindow = buildWindowFilter(now, windowDays);
  const excluded = toExcludedSet(excludedTxIds);

  interface Bucket extends FrequentMerchant {
    categoryCounts: Map<
      string,
      { count: number; manualLabel?: string | undefined }
    >;
  }
  const byKey = new Map<string, Bucket>();

  const addHit = (
    rawName: string,
    amount: number,
    ts: number,
    categoryId: string,
    manualLabel?: string,
  ) => {
    const name = rawName.trim();
    if (!name) return;
    const key = merchantKey(name);
    let bucket = byKey.get(key);
    if (!bucket) {
      bucket = {
        name,
        key,
        count: 0,
        total: 0,
        lastUsedTs: 0,
        categoryCounts: new Map(),
      };
      byKey.set(key, bucket);
    }
    bucket.count += 1;
    bucket.total += amount;
    if (ts > bucket.lastUsedTs) bucket.lastUsedTs = ts;
    const prev = bucket.categoryCounts.get(categoryId) || {
      count: 0,
      manualLabel,
    };
    bucket.categoryCounts.set(categoryId, {
      count: prev.count + 1,
      manualLabel: prev.manualLabel || manualLabel,
    });
  };

  const txList = Array.isArray(transactions) ? transactions : [];
  for (const tx of txList) {
    if (!tx || excluded.has(tx.id)) continue;
    if (!Number.isFinite(tx.amount) || tx.amount >= 0) continue;
    const ts = toTimestampMs(tx);
    if (!inWindow(ts)) continue;
    const overrideId = txCategories[tx.id];
    const cat = getExpenseCategoryForTransaction(
      tx,
      overrideId,
      customCategories,
    );
    if (!cat || cat.id === INTERNAL_TRANSFER_ID) continue;
    addHit(
      tx.merchant || tx.description || "",
      Math.abs(tx.amount / 100),
      ts,
      cat.id,
    );
  }

  const manualList = Array.isArray(manualExpenses) ? manualExpenses : [];
  for (const me of manualList) {
    if (!me) continue;
    const amount = getManualExpenseAmount(me, excluded);
    if (amount === undefined) continue;
    const ts = toManualTs(me);
    if (!inWindow(ts)) continue;
    const canonicalId = manualCategoryToCanonicalId(me.category, me.date);
    if (canonicalId === INTERNAL_TRANSFER_ID) continue;
    addHit(me.description || "", amount, ts, canonicalId, me.category);
  }

  const arr: FrequentMerchant[] = Array.from(byKey.values()).map((bucket) => {
    let bestId: string | undefined;
    let bestCount = 0;
    let bestManual: string | undefined;
    for (const [id, info] of bucket.categoryCounts) {
      if (info.count > bestCount) {
        bestId = id;
        bestCount = info.count;
        bestManual = info.manualLabel;
      }
    }
    return {
      name: bucket.name,
      key: bucket.key,
      count: bucket.count,
      total: Math.round(bucket.total),
      lastUsedTs: bucket.lastUsedTs,
      suggestedCategoryId: bestId,
      suggestedManualCategory:
        bestManual ||
        (bestId ? CANONICAL_TO_MANUAL_LABEL[bestId] : undefined) ||
        undefined,
    };
  });

  arr.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.total !== a.total) return b.total - a.total;
    return b.lastUsedTs - a.lastUsedTs;
  });
  // Ховаємо випадкові одноразові мерчанти — персоналізація має сенс від 2-го
  // використання; limit лишаємо прозорим — виклик може взяти менше.
  return arr.filter((m) => m.count >= 2).slice(0, limit);
}
