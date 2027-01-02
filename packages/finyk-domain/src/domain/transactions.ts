/**
 * Уніфікована модель транзакції Фініка.
 *
 * Нормалізована форма ОДНА для всіх джерел: manual, monobank, ai, import.
 * Включає канонічні поля (date/categoryId/type/merchant/note) та legacy-поля
 * (time/description/mcc/_source/_accountId…), щоб не ламати існуючий UI
 * та сумісність зі старими даними в localStorage.
 *
 * amount — у signed minor units (копійках), як і раніше. UI-код навколо
 * очікує саме такий формат, тож одиниці зберігаємо, а нові поля лише додаємо.
 */

import {
  MANUAL_FX_CURRENCY_CODES,
  readManualFx,
  type ManualExpenseFx,
} from "./manualExpenseFx.js";
import { CASH_ACCOUNT_ID, CURRENCY, INTERNAL_TRANSFER_ID } from "../constants";
import { txTimeMs } from "../lib/transactions.js";
import type { Transaction, TransactionSource, TransactionType } from "./types";

interface NormalizeDefaults {
  source?: TransactionSource | string;
  accountId?: string | null;
  categoryId?: string;
}

// Довільний "сирий" інпут — використовуємо індексний тип, щоб не плодити any.
// Поля опційні та неточно типізовані, бо приходять з різних джерел.
type RawTxInput = {
  id?: string | number | undefined;
  amount?: number | string | undefined;
  time?: number | string | undefined;
  date?: string | number | Date | undefined;
  createdAt?: string | number | Date | undefined;
  description?: string | undefined;
  mcc?: number | string | undefined;
  categoryId?: string | undefined;
  category?: string | undefined;
  merchant?: string | undefined;
  merchantName?: string | undefined;
  note?: string | undefined;
  comment?: string | undefined;
  type?: string | undefined;
  source?: string | undefined;
  _source?: string | undefined;
  manual?: boolean | undefined;
  _manual?: boolean | undefined;
  manualId?: string | number | undefined;
  _manualId?: string | number | undefined;
  accountId?: string | null | undefined;
  _accountId?: string | null | undefined;
  raw?: unknown;
  currencyCode?: number | string | undefined;
  operationAmount?: number | string | undefined;
  /** Валюта РАХУНКУ (Monobank), у ній лежить `amount`. */
  accountCurrencyCode?: number | undefined;
  /** Гривнева сума операції валютного рахунку за курсом НБУ, копійки. */
  amountUah?: number | null | undefined;
  /** Курс НБУ, за яким рахувалась `amountUah`. */
  fxRate?: { uahPerUnit: number; date: string } | null | undefined;
} & Record<string, unknown>;

const UAH_CODE = CURRENCY.UAH as number;
const MAX_DATE_SECONDS = 8_640_000_000_000;

// Внутрішні category ids, які трактуються як переказ між власними рахунками.
const TRANSFER_CATEGORY_IDS = new Set([INTERNAL_TRANSFER_ID, "transfer"]);

// Назви джерел у "сирому" вигляді → канонічні TransactionSource.
const SOURCE_ALIASES: Record<string, TransactionSource> = {
  manual: "manual",
  mono: "mono",
  monobank: "mono",
  ai: "ai",
  "ai-analysis": "ai",
  import: "import",
  privat: "import",
  privatbank: "import",
};

/**
 * Читає довільне значення дати/часу в unix-секунди; `null`, якщо нечитане.
 * Підтримує: number (мс або сек), числовий рядок (`"1763000000"`), Date,
 * `DD.MM.YYYY` (день.місяць, а не MM.DD як у V8), ISO та інші формати `Date`.
 */
function parseTimestampSeconds(input: unknown): number | null {
  if (typeof input === "number") {
    return Number.isFinite(input) ? Math.floor(txTimeMs(input) / 1000) : null;
  }
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (typeof input !== "string") return null;
  const str = input.trim();
  if (str === "") return null;
  // Числовий рядок часу: секунди чи мілісекунди (9+ цифр, щоб не плутати з роком).
  if (/^\d{9,}$/.test(str)) {
    return Math.floor(txTimeMs(Number(str)) / 1000);
  }
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(str);
  if (dmy) {
    const [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    const ms = Date.UTC(y, m - 1, d);
    const back = new Date(ms);
    if (
      back.getUTCFullYear() !== y ||
      back.getUTCMonth() !== m - 1 ||
      back.getUTCDate() !== d
    ) {
      return null;
    }
    return Math.floor(ms / 1000);
  }
  // Перевіряємо записаний день окремо: часовий пояс може змінити день UTC.
  if (/^\d{4}-\d{2}-\d{2}(?:[Tt ]|$)/.test(str)) {
    const day = str.slice(0, 10);
    const midnight = new Date(`${day}T00:00:00Z`);
    if (
      !Number.isFinite(midnight.getTime()) ||
      midnight.toISOString().slice(0, 10) !== day
    ) {
      return null;
    }
  }
  const parsed = new Date(str).getTime();
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

/**
 * Дата/час → unix-секунди. Відсутнє значення (`undefined`/`null`/`""`) —
 * новий запис без часу, «зараз». Присутнє, але нечитане — `0` (епоха):
 * стабільний фолбек, який не переїжджає між викликами й місяцями, а рядок
 * лишається помітним у списку замість тихого «сьогодні».
 */
function toSafeTimestampSeconds(input: unknown): number {
  if (input === undefined || input === null || input === "") {
    return Math.floor(Date.now() / 1000);
  }
  const seconds = parseTimestampSeconds(input);
  return seconds !== null && Math.abs(seconds) <= MAX_DATE_SECONDS
    ? seconds
    : 0;
}

// Мінімум до копійок; число → round; інше → 0. Уникаємо -0.
function toSafeAmountMinorUnits(input: unknown): number {
  const n = Number(input);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n);
  return rounded === 0 ? 0 : rounded;
}

// Канонічне джерело з будь-якого alias, з фолбеком на defaults/manual-детект.
function resolveSource(
  input: RawTxInput,
  defaults: NormalizeDefaults,
): TransactionSource {
  const raw =
    input?.source ??
    input?._source ??
    defaults?.source ??
    (input?._manual || input?.manual ? "manual" : null);
  if (!raw) return "import";
  const key = String(raw).toLowerCase();
  return SOURCE_ALIASES[key] || "import";
}

// Тип транзакції: якщо категорія — внутрішній переказ → 'transfer';
// інакше за знаком суми.
function resolveType(
  categoryId: string,
  amount: number,
  explicitType: string | undefined,
): TransactionType {
  if (
    explicitType === "expense" ||
    explicitType === "income" ||
    explicitType === "transfer"
  ) {
    return explicitType;
  }
  if (categoryId && TRANSFER_CATEGORY_IDS.has(categoryId)) return "transfer";
  return amount > 0 ? "income" : "expense";
}

// Витягує categoryId з різних форм сирого input.
function resolveCategoryId(input: RawTxInput | null | undefined): string {
  if (!input) return "";
  if (typeof input.categoryId === "string" && input.categoryId) {
    return input.categoryId;
  }
  // manual-транзакції зберігають id категорії у raw.category або в полі category.
  const raw =
    input.raw && typeof input.raw === "object"
      ? (input.raw as Record<string, unknown>)
      : null;
  const fromRaw =
    raw && typeof raw["category"] === "string" ? raw["category"] : "";
  const fromInput = typeof input.category === "string" ? input.category : "";
  return fromRaw || fromInput || "";
}

// merchant: явне поле > merchantName/vendor > опис для банківських джерел.
function resolveMerchant(
  input: RawTxInput | null | undefined,
  source: TransactionSource,
): string | undefined {
  if (!input) return undefined;
  if (typeof input.merchant === "string" && input.merchant.trim()) {
    return input.merchant.trim();
  }
  if (typeof input.merchantName === "string" && input.merchantName.trim()) {
    return input.merchantName.trim();
  }
  // Для mono/import description ≈ merchant; для manual краще не дублювати.
  if (
    (source === "mono" || source === "import") &&
    typeof input.description === "string"
  ) {
    const d = input.description.trim();
    return d || undefined;
  }
  return undefined;
}

// note: явне поле > comment > для manual — description.
function resolveNote(
  input: RawTxInput | null | undefined,
  source: TransactionSource,
): string | undefined {
  if (!input) return undefined;
  if (typeof input.note === "string" && input.note.trim()) {
    return input.note.trim();
  }
  if (typeof input.comment === "string" && input.comment.trim()) {
    return input.comment.trim();
  }
  if (source === "manual" && typeof input.description === "string") {
    const d = input.description.trim();
    return d || undefined;
  }
  return undefined;
}

/**
 * Нормалізує довільну "сиру" транзакцію у єдину модель Transaction.
 *
 * Генерує id, приводить date до ISO, гарантує що amount — number,
 * заповнює дефолти відсутніх полів та зберігає legacy-поля для сумісності.
 */
export function normalizeTransaction(
  input: RawTxInput | null | undefined,
  defaults: NormalizeDefaults = {},
): Transaction {
  const tx: RawTxInput = input || {};
  const source = resolveSource(tx, defaults);

  const manual = Boolean(tx.manual ?? tx._manual ?? source === "manual");
  const manualId = tx.manualId ?? tx._manualId;
  const accountId = tx.accountId ?? tx._accountId ?? defaults.accountId ?? null;
  // Операція не-гривневого рахунку (спека finyk-fx-nbu.md): `amount` у
  // валюті РАХУНКУ, тож канонічною сумою стає гривневий еквівалент за
  // курсом НБУ, а валютна сума їде окремо в `accountAmount`. Так усі
  // підсумки (ліміти, бюджети, аналітика, чат) рахують гривні без латок у
  // споживачах. Без курсу `amount` лишається валютним, і `foreignAccountTx`
  // виключає рядок із підсумків.
  const accountCurrencyCode =
    typeof tx.accountCurrencyCode === "number" &&
    Number.isInteger(tx.accountCurrencyCode)
      ? tx.accountCurrencyCode
      : null;
  const foreignAccount =
    accountCurrencyCode !== null && accountCurrencyCode !== UAH_CODE;
  const amountUah =
    foreignAccount &&
    typeof tx.amountUah === "number" &&
    Number.isFinite(tx.amountUah)
      ? Math.round(tx.amountUah)
      : null;
  const fxRate =
    foreignAccount &&
    tx.fxRate &&
    Number.isFinite(tx.fxRate.uahPerUnit) &&
    typeof tx.fxRate.date === "string"
      ? { uahPerUnit: tx.fxRate.uahPerUnit, date: tx.fxRate.date }
      : null;
  const accountAmount = foreignAccount
    ? toSafeAmountMinorUnits(tx["accountAmount"] ?? tx.amount)
    : null;
  const normalizedAmount = amountUah ?? toSafeAmountMinorUnits(tx.amount);
  const time = toSafeTimestampSeconds(tx.time ?? tx.date ?? tx.createdAt);
  const date = new Date(time * 1000).toISOString();

  const categoryId =
    resolveCategoryId(tx) ||
    (defaults.categoryId ? String(defaults.categoryId) : "");
  const type = resolveType(categoryId, normalizedAmount, tx.type);
  const merchant = resolveMerchant(tx, source);
  const note = resolveNote(tx, source);

  // Стабільний id: або власний, або детермінований від source/time/amount + рандомний хвіст.
  const fallbackId = `${source}_${time}_${normalizedAmount}_${crypto.randomUUID()}`;

  // legacy _source: якщо на вхід приходив оригінальний label (monobank/privatbank/unknown)
  // — зберігаємо його для існуючих перевірок у UI (TxRow і т.п.).
  const legacySource =
    typeof tx._source === "string" && tx._source
      ? tx._source
      : typeof tx.source === "string" && tx.source
        ? tx.source
        : typeof defaults.source === "string" && defaults.source
          ? defaults.source
          : source;

  return {
    // Канонічні поля — єдиний формат для всіх споживачів логіки.
    id:
      tx.id !== undefined && tx.id !== null && tx.id !== ""
        ? String(tx.id)
        : fallbackId,
    amount: normalizedAmount,
    date,
    categoryId,
    type,
    merchant,
    note,
    source,

    // Legacy-поля для сумісності з існуючим UI та старими даними.
    time,
    description: String(tx.description || ""),
    mcc: Number.isFinite(Number(tx.mcc)) ? Number(tx.mcc) : 0,
    accountId: accountId == null ? null : String(accountId),
    manual,
    manualId: manualId == null ? undefined : String(manualId),
    raw: tx.raw || undefined,

    // Валюта операції й сума в ній (Monobank). Без цих полів рядок показував
    // `amount` у валюті РАХУНКУ як гривню, а `foreignAccountTx` не мав чого
    // порівнювати (Журнал рішень finyk 2026-11-25).
    ...(Number.isFinite(Number(tx.currencyCode)) && tx.currencyCode != null
      ? { currencyCode: Number(tx.currencyCode) }
      : {}),
    ...(Number.isFinite(Number(tx.operationAmount)) &&
    tx.operationAmount != null
      ? { operationAmount: Math.round(Number(tx.operationAmount)) }
      : {}),
    ...(accountCurrencyCode !== null ? { accountCurrencyCode } : {}),
    // Комісія банку (Monobank `commissionRate`: копійки валюти рахунку, не
    // відсоток). Раніше губилась тут; читає `calcBankCommissions`.
    ...(tx["commissionRate"] != null &&
    Number.isFinite(Number(tx["commissionRate"])) &&
    Number(tx["commissionRate"]) > 0
      ? { commissionRate: Math.round(Number(tx["commissionRate"])) }
      : {}),
    ...(foreignAccount ? { accountAmount, amountUah, fxRate } : {}),

    _source: legacySource,
    _accountId: accountId == null ? null : String(accountId),
    _manual: manual,
    _manualId: manualId == null ? undefined : String(manualId),
  };
}

export function normalizeTransactions(
  items: readonly RawTxInput[] | null | undefined,
  defaults: NormalizeDefaults = {},
): Transaction[] {
  const list = Array.isArray(items) ? items : [];
  return list.map((tx) => normalizeTransaction(tx, defaults));
}

// Відфільтровує транзакції, які не беруть участь у ФІНІК-статистиці
// (приховані користувачем, внутрішні перекази, погашення боргів…).
// Використовується сторінками Overview/Budgets замість inline-фільтра.
export function filterStatTransactions(
  transactions: readonly Transaction[] | null | undefined,
  excludedTxIds: Set<string> | Iterable<string> | null | undefined,
): Transaction[] {
  if (!Array.isArray(transactions)) return [];
  const excluded =
    excludedTxIds instanceof Set
      ? excludedTxIds
      : new Set<string>(
          excludedTxIds ? (excludedTxIds as Iterable<string>) : [],
        );
  return transactions.filter((t) => t && !excluded.has(t.id));
}

// Захищаємось від "сирих" входів з неправильною формою: нормалізуємо
// лише валідні обʼєкти, пропускаємо пусті/null/недійсні записи та гарантуємо
// унікальність за стабільним id. Остання транзакція з тим же id виграє —
// це важливо для merge між cache + network, коли сервер повернув свіжу копію.
export function dedupeAndSortTransactions(
  items:
    | readonly RawTxInput[]
    | readonly Transaction[]
    | readonly (RawTxInput | Transaction)[]
    | null
    | undefined,
): Transaction[] {
  if (!Array.isArray(items)) return [];
  const safe = items.filter(
    (tx): tx is RawTxInput => tx != null && typeof tx === "object",
  );
  const map = new Map<string, Transaction>();
  for (const tx of normalizeTransactions(safe)) {
    if (tx.id) map.set(tx.id, tx);
  }
  return Array.from(map.values()).sort((a, b) => (b.time || 0) - (a.time || 0));
}

/**
 * Перетворює збережену manual-витрату (`addManualExpense`-entry) у
 * нормалізовану Transaction. Зберігає amount у копійках зі знаком, похідним
 * від `kind` (expense → відʼємний, income → додатний), та проставляє
 * categoryId з поля `category`.
 */
export interface ManualExpenseEntry {
  id: string | number;
  date?: string;
  description?: string;
  amount?: number | string;
  category?: string;
  kind?: string;
  /**
   * Legacy alias для `kind`: HubChat chat-actions (`finykActions/transactions.ts`)
   * штампували цей запис як `type: "income" | "expense"` до появи `kind` у
   * формі ручного вводу. Читається як fallback у {@link resolveManualExpenseKind},
   * ніколи не пишеться новим кодом.
   */
  type?: string;
  /**
   * Рахунок запису (Р3 спеки `finyk-analytics-v3.md`): `"cash"` означає
   * «Готівку на руках», відсутнє поле означає «Без рахунку».
   */
  account?: "cash";
  /** Валюта запису; `amount` тоді вже гривневий еквівалент. */
  fx?: ManualExpenseFx;
}

export type ManualExpenseKind = "expense" | "income";

/**
 * Визначає ефективний `kind` manual-запису: `kind` має пріоритет; за
 * відсутності — легасі поле `type` (HubChat-записи, зроблені до появи
 * `kind`); інакше — `"expense"` (старі записи без жодного поля лишаються
 * валідними без міграції даних).
 */
export function resolveManualExpenseKind(
  entry:
    | { kind?: string | null | undefined; type?: string | null | undefined }
    | null
    | undefined,
): ManualExpenseKind {
  if (entry?.kind === "income" || entry?.kind === "expense") return entry.kind;
  if (entry?.type === "income") return "income";
  return "expense";
}

export function manualExpenseTransactionId(
  id: ManualExpenseEntry["id"],
): string {
  return `manual_${id}`;
}

export function manualExpenseToTransaction(
  entry: ManualExpenseEntry | null | undefined,
): Transaction {
  const e: ManualExpenseEntry = entry || { id: "" };
  const time = e.date ? (parseTimestampSeconds(e.date) ?? 0) : 0;
  const isIncome = resolveManualExpenseKind(e) === "income";
  const amountMinor = Math.abs(Math.round(Number(e.amount || 0) * 100));
  const sign = isIncome ? 1 : -1;
  const fx = readManualFx(e.fx);
  return normalizeTransaction(
    {
      id: manualExpenseTransactionId(e.id),
      manual: true,
      manualId: e.id,
      time,
      // UI зберігає amount як додатнє число у гривнях → конвертуємо у
      // копійки зі знаком за kind (expense мінус, income плюс).
      amount: sign * amountMinor,
      description: e.description || "",
      mcc: 0,
      // Та сама форма, що й в операції валютної картки: рядок списку, пошук
      // підписок і повернень читають її без окремої гілки для ручних.
      ...(fx
        ? {
            accountCurrencyCode: MANUAL_FX_CURRENCY_CODES[fx.currency],
            accountAmount: sign * Math.round(fx.amount * 100),
            amountUah: sign * amountMinor,
            fxRate: fx.asOf
              ? { uahPerUnit: fx.uahPerUnit, date: fx.asOf }
              : null,
          }
        : {}),
      raw: { category: e.category },
    },
    {
      source: "manual",
      accountId: e.account === "cash" ? CASH_ACCOUNT_ID : null,
      categoryId: e.category || "",
    },
  );
}

/**
 * Банківський потік плюс ручні витрати, одним списком.
 *
 * Ручні витрати живуть у storage, а не в потоці транзакцій банку, тож
 * кожен селектор, який рахує «скільки витрачено», мусить домержити їх сам.
 * Овервʼю це робило інлайном, а інсайт-хуки отримували сирий банківський
 * потік - і на одному екрані плашка лімітів казала «Продукти 140%
 * перевищено», поки інсайт тих самих грошей не бачив (браузерна перевірка
 * 2026-08-31, готівкова витрата 4 200 грн при ліміті 3 000). Спільна
 * функція існує, щоб наступний виклик не повторив розходження.
 *
 * Вікно не звужує: місячний clamp і фільтр виключень лишаються на совісті
 * виклику - `useCoffeeLimitInsight` порівнює два місяці, тож клампувати
 * тут було б помилкою.
 */
export function withManualExpenses(
  transactions: readonly Transaction[] | null | undefined,
  manualExpenses: readonly ManualExpenseEntry[] | null | undefined,
): Transaction[] {
  const bank = Array.isArray(transactions) ? [...transactions] : [];
  if (!Array.isArray(manualExpenses) || manualExpenses.length === 0) {
    return bank;
  }
  return [...bank, ...manualExpenses.map(manualExpenseToTransaction)];
}
