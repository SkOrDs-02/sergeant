import { formatNumberUk, getWeekKey } from "@sergeant/shared";
import { formatDayRangeUk } from "@shared/lib/time/dayKeyLabel";

/**
 * Підпис періоду для фінансових зведень. `todayKey` потрібен, щоб рік
 * дописувався лише тоді, коли він відрізняється від поточного: без нього
 * `formatDayKeyUk` пише його завжди («28 вер 2026 – 1 жов 2026»). Відносні
 * слова вимкнено навмисно (`relative: false`): фінансові вибірки майже
 * завжди про минуле, і «сьогодні» посеред звіту за місяць читається гірше за
 * дату.
 */
const finykRange = (from: string, to: string): string =>
  formatDayRangeUk(from, to, { todayKey: getKyivDayKey(), relative: false });
import {
  buildFinykExcludedTxIds,
  getCategory,
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
  getTxStatAmount,
  type CategoryLike,
  type TxSplitsLike,
} from "@sergeant/finyk-domain/utils";
import {
  applyRefundCreditsToUahBuckets,
  collectRefundCredits,
  type RefundCredit,
} from "@sergeant/finyk-domain/lib/refundCredits";
import { sanitizeTxSplitList } from "@sergeant/finyk-domain/lib/transactions";
import { txSplitsFor } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import { INTERNAL_TRANSFER_ID } from "@sergeant/finyk-domain/constants";
import { assetTransferTxIds } from "@sergeant/finyk-domain/domain/assets";
import { stripRefundMarker } from "@sergeant/finyk-domain/lib/refundCredits";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import { clamp, isoOrUndef, normalizeText } from "./queryArgs";
import { getCachedFinykSqliteState } from "../../../modules/finyk/lib/sqliteReader";
import { getVisibleFinykMonoMirrorState } from "../../../modules/finyk/lib/monoMirrorReader";
import {
  hasFinykTxKey,
  matchesAmountTolerance,
  toDisplayAmount,
  toIsoDay,
  txSourceOf,
  type FinykSearchTx,
} from "./finykActions/search";
import { listFinykItems } from "./finykActions/items";
import type {
  ChatAction,
  ChatActionResult,
  ListFinykItemsAction,
} from "./types";

/**
 * Read-only "talk to your data" виконавці для Фініка (PR1 talk-to-your-data).
 * Дзеркало серверних `QUERY_FINYK_TOOLS` (`toolDefs/queryFinyk.ts`). Жоден з
 * них НЕ пише у localStorage — лише читають (manual + bank) і повертають
 * числові відповіді / агрегації.
 *
 * AI-CONTEXT (W1-CANON-AGG, стадія 2b): тут живуть ДВА всесвіти, і різниця
 * між ними навмисна.
 *   - `readQueryTransactions` — всесвіт ПОШУКУ: відсіює лише `hidden`.
 *     Транзакція, виключена зі статистики, все одно має знаходитись, коли
 *     користувач питає «де мій переказ на 500?».
 *   - `readStatTransactions` — всесвіт СТАТИСТИКИ: канонічний excluded-set
 *     (`buildFinykExcludedTxIds` — hidden + внутрішні перекази + погашення
 *     боргів + явно виключені), плюс спліти в сумі. Його бачать
 *     `aggregate_spending` і `compare_periods`, бо це метрика «витрати за
 *     період», і вона мусить збігатися з рештою поверхонь.
 * До стадії 2b обидві тулзи рахували по всесвіту пошуку й без сплітів — на
 * фікстурі parity-тесту це давало 2500 грн проти 1150 канонічних.
 *
 * Реєструється у `hubChatActions.ts` dispatch-chain окремою гілкою, не
 * чіпаючи мутаційний `handleFinykAction`.
 *
 * AI-NOTE: `readQueryTransactions` навмисно дублює приватний
 * `readSearchTransactions` з `finykActions/search.ts` — той не експортовано, а
 * експорт re-stage-ив би файл під `no-raw-storage-key` burndown. Тримаємо
 * читання тут із локальним disable; чисті трансформери (`toIsoDay`,
 * `toDisplayAmount`) переюзаємо з search.ts.
 */

interface QueryTransactionsAction {
  name: "query_transactions";
  input: {
    query?: string;
    category?: string;
    type?: string;
    amount?: number | string;
    amount_tolerance?: number | string;
    date_from?: string;
    date_to?: string;
    limit?: number | string;
  };
}

interface AggregateSpendingAction {
  name: "aggregate_spending";
  input: {
    group_by?: string;
    type?: string;
    date_from?: string;
    date_to?: string;
    top?: number | string;
  };
}

interface ComparePeriodsAction {
  name: "compare_periods";
  input: {
    period_a_from?: string;
    period_a_to?: string;
    period_b_from?: string;
    period_b_to?: string;
    metric?: string;
  };
}

type TxDirection = "income" | "expense";
type GroupBy = "category" | "day" | "week" | "month" | "merchant";
type CompareMetric = "spending" | "income" | "count";

type RawTx = {
  id?: string;
  time?: number | string;
  date?: string;
  description?: string;
  merchant?: string;
  amount?: number | string;
  /** Ручна витрата: збережений id категорії. У банківського рядка поля немає. */
  category?: string;
  /** Банківський рядок: MCC і серверний слаг категорії (`categorySlug`). */
  mcc?: number | string;
  categoryId?: string;
  type?: string;
};

// ─── data source ─────────────────────────────────────────────────────────────

/**
 * Unified read of Finyk transactions (manual грн + bank kopiykas), hidden
 * filtered. Mirror of the private `readSearchTransactions` in
 * `finykActions/search.ts`.
 *
 * `category` тут — лише ЯВНИЙ id: користувацький override
 * (`txCategories[id]`) > серверний `categoryId` банківського рядка > збережена
 * категорія ручної витрати. Підпис і групування дає `resolveTxCategory`, що
 * додає MCC / ключові слова — банківська транзакція власного `category` не має,
 * тож без цього кроку все, що не перекатегоризовано вручну, падало в «Без
 * категорії».
 */
function readQueryTransactions(): FinykSearchTx[] {
  const sqlite = getCachedFinykSqliteState();
  const manual = sqlite.manualExpenses as RawTx[];
  const bankTxs = getVisibleFinykMonoMirrorState().transactions as RawTx[];
  const txCategories = sqlite.txCategories;
  const hidden = new Set(sqlite.hiddenTransactions);

  const map =
    (source: "manual" | "bank", dateField: (tx: RawTx) => unknown) =>
    (tx: RawTx): FinykSearchTx | null => {
      const id = String(tx.id || "").trim();
      if (!id || hasFinykTxKey(hidden, id, source)) return null;
      const amount = Number(tx.amount);
      const mcc = Number(tx.mcc);
      return {
        id,
        date: toIsoDay(dateField(tx)),
        amount: Number.isFinite(amount) ? amount : 0,
        description: String(tx.description || tx.merchant || ""),
        // Маркер повернення (`refund:<кат>`) не категорія: ні моделі, ні UI.
        category:
          stripRefundMarker(txCategories[id]) ||
          tx.categoryId ||
          tx.category ||
          "",
        mcc: Number.isFinite(mcc) ? mcc : 0,
        type: tx.type,
        source,
      };
    };

  return [
    ...manual.map(map("manual", (tx) => tx.date)),
    ...bankTxs.map(map("bank", (tx) => tx.date || tx.time)),
  ].filter((tx): tx is FinykSearchTx => tx !== null);
}

/**
 * Всесвіт СТАТИСТИКИ: пошуковий всесвіт мінус канонічний excluded-set.
 * Той самий набір, що обслуговує Overview, дайджест, Hub-Reports і
 * HubChat-контекст (`buildFinykExcludedTxIds`), тож «витрати за період» на
 * усіх цих поверхнях відповідають на одне питання однаково.
 */
function readStatTransactions(): FinykSearchTx[] {
  const sqlite = getCachedFinykSqliteState();
  // CALC-1 (2026-09-01 product audit): `transactions` carries the manual
  // records — only THEY tag a transfer on the record itself
  // (`category: "internal_transfer"`); bank transactions are tagged via
  // the `txCategories` map. Without it a manual `internal_transfer` was
  // counted as a real expense here, diverging from Overview/Operations/
  // quick-stats (`useStorage.ts`, PR #1000), which already pass this.
  //
  // Deliberately NOT `manualExpenseToTransaction` (canonical universe
  // helper): it prefixes the id (`manual_<id>`), but `readQueryTransactions`
  // above keeps the record's own raw id so `query_transactions` /
  // `change_category` can report and edit by that same id. Only `id` +
  // `categoryId` matter for the transfer check (`isTxLevelTransfer`), so a
  // minimal same-id-scheme entry is enough — no risk of the two universes'
  // id schemes silently diverging again.
  const excluded = buildFinykExcludedTxIds({
    hiddenTxIds: sqlite.hiddenTransactions,
    txCategories: sqlite.txCategories,
    receivables: sqlite.receivables,
    excludedStatTxIds: sqlite.excludedStatTxIds,
    cashOnHand: sqlite.cashOnHand,
    transactions: [
      ...sqlite.manualExpenses.map((entry) => ({
        id: String(entry.id ?? ""),
        amount: 0,
        categoryId: String(entry.category ?? ""),
      })),
      // Банк: пари «списання ↔ скасування» ловляться лише коли обидві ноги
      // у вході (рішення власника 2026-10-01), тож чат рахує їх так само,
      // як Огляд і Звіти.
      ...getVisibleFinykMonoMirrorState().transactions,
    ],
    assetTransferTxIds: assetTransferTxIds(sqlite.manualAssets),
  });
  return readQueryTransactions().filter(
    (tx) => !hasFinykTxKey(excluded, tx.id, txSourceOf(tx)),
  );
}

function readTxSplits(): TxSplitsLike {
  return getCachedFinykSqliteState().txSplits;
}

// ─── helpers ────────────────────────────────────────────────────────────────

function parseNum(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function normalizeType(value: unknown): TxDirection | undefined {
  const s = normalizeText(value);
  if (s === "expense" || s === "витрати" || s === "витрата") return "expense";
  if (s === "income" || s === "дохід" || s === "доходи") return "income";
  return undefined;
}

function normalizeGroupBy(value: unknown): GroupBy {
  const s = normalizeText(value);
  if (s === "day" || s === "день") return "day";
  if (s === "week" || s === "тиждень") return "week";
  if (s === "month" || s === "місяць") return "month";
  if (s === "merchant" || s === "мерчант") return "merchant";
  return "category";
}

function normalizeMetric(value: unknown): CompareMetric {
  const s = normalizeText(value);
  if (s === "income" || s === "дохід") return "income";
  if (s === "count" || s === "кількість") return "count";
  return "spending";
}

function txSource(tx: FinykSearchTx): "manual" | "bank" {
  // Classify by the read-time `source` tag / `type` field — NOT the
  // `m_` id prefix. AI/server-created manual expenses use a server UUID
  // (no `m_`), so the old prefix check misread them as bank rows and
  // `txDirection` then used amount-sign instead of `type`, counting an
  // AI expense (positive amount + type:"expense") as income.
  return txSourceOf(tx);
}

/** Напрям транзакції: manual — за полем `type`, bank — за знаком суми. */
function txDirection(tx: FinykSearchTx): TxDirection {
  if (txSource(tx) === "manual") {
    return tx.type === "income" ? "income" : "expense";
  }
  return tx.amount < 0 ? "expense" : "income";
}

/**
 * Абсолютна сума у грн (kopiyka-нормалізація для bank — у `toDisplayAmount`).
 *
 * `txSplits` передають ЛИШЕ статистичні викликачі: розбита транзакція входить
 * у витрати тією часткою, що не є внутрішнім переказом (канонічний
 * `getTxStatAmount`). Пошук splits НЕ передає навмисно — на питання «знайди
 * транзакцію на 1000 грн» має відповідати фактична сума списання, а не її
 * статистична частка. Спліти живуть лише на банківських рядках, тож
 * `manual` іде повз них.
 */
function txAmountGrn(tx: FinykSearchTx, txSplits?: TxSplitsLike): number {
  const source = txSource(tx);
  if (source === "bank") {
    return getTxStatAmount({ id: tx.id, amount: tx.amount }, txSplits ?? {});
  }
  return toDisplayAmount(tx, source);
}

function readCustomCats(): unknown[] {
  return getCachedFinykSqliteState().customCategories;
}

/**
 * Категорія операції — той самий резолв, що в рядку транзакції, деталях і
 * HubChat-контексті (`hubChatContext/finance.ts`): явний id (override /
 * серверний слаг / збережена категорія) → MCC → ключові слова опису →
 * «Інше». Розгалуження за напрямком обовʼязкове: expense-резолвер віддав би
 * ручній зарплаті «Інше» замість «Зарплата».
 */
function resolveTxCategory(
  tx: FinykSearchTx,
  customCats: unknown[],
): CategoryLike {
  const input = {
    description: tx.description,
    mcc: tx.mcc ?? 0,
    source: txSource(tx),
    date: tx.date || undefined,
  };
  return txDirection(tx) === "income"
    ? getIncomeCategoryForTransaction(input, tx.category, customCats)
    : getExpenseCategoryForTransaction(input, tx.category, customCats);
}

function categoryLabel(tx: FinykSearchTx, customCats: unknown[]): string {
  const cat = resolveTxCategory(tx, customCats);
  return cat.label || cat.id;
}

function withinRange(
  tx: FinykSearchTx,
  from: string | undefined,
  to: string | undefined,
): boolean {
  if (from && (!tx.date || tx.date < from)) return false;
  if (to && (!tx.date || tx.date > to)) return false;
  return true;
}

/** Точна сума операцій: копійки зберігаються (до 2 знаків, кома). */
function fmtGrnExact(n: number): string {
  return formatNumberUk(n, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function groupKeyFor(
  tx: FinykSearchTx,
  groupBy: GroupBy,
  customCats: unknown[],
): string {
  switch (groupBy) {
    case "day":
      return tx.date || "без дати";
    case "week":
      return tx.date ? getWeekKey(new Date(`${tx.date}T12:00:00`)) : "без дати";
    case "month":
      return tx.date ? tx.date.slice(0, 7) : "без дати";
    case "merchant":
      return tx.description.trim() || "Без опису";
    case "category":
      return categoryLabel(tx, customCats);
  }
}

// ─── повернення (2026-11-29) ────────────────────────────────────────────────

/** Підтверджені повернення, чий київський день потрапляє в `[from, to]`. */
function readRefundCreditsInRange(from: string, to: string): RefundCredit[] {
  const sqlite = getCachedFinykSqliteState();
  return collectRefundCredits({
    transactions: getVisibleFinykMonoMirrorState().transactions as never,
    txCategories: sqlite.txCategories,
    excludedStatTxIds: sqlite.excludedStatTxIds,
    hiddenTxIds: sqlite.hiddenTransactions,
  }).filter((c) => {
    const day = getKyivDayKey(c.timeMs);
    return day >= from && day <= to;
  });
}

/** Частки витрати за категоріями. Операція рахується в кожній категорії один раз. */
function expenseCategoryPortions(
  tx: FinykSearchTx,
  txSplits: TxSplitsLike,
  customCats: unknown[],
): Map<string, { amount: number; label: string }> {
  const parts =
    txSource(tx) === "bank"
      ? sanitizeTxSplitList(txSplitsFor(txSplits, tx.id))
      : [];
  if (parts.length === 0) {
    const { id, label } = resolveTxCategory(tx, customCats);
    return new Map([[id, { amount: txAmountGrn(tx), label: label || id }]]);
  }
  const portions = new Map<string, { amount: number; label: string }>();
  for (const { categoryId, amount } of parts) {
    if (!categoryId || categoryId === INTERNAL_TRANSFER_ID) continue;
    const portion = portions.get(categoryId) ?? {
      amount: 0,
      label: getCategory("", 0, categoryId, customCats).label || categoryId,
    };
    portion.amount += amount ?? 0;
    portions.set(categoryId, portion);
  }
  return portions;
}

/**
 * Скільки повернення реально знімає з витрат `rows` (канонічне правило:
 * по категорії, не нижче нуля), розкладено по id категорій, копійки.
 */
function refundAppliedFor(
  rows: readonly FinykSearchTx[],
  credits: readonly RefundCredit[],
  txSplits: TxSplitsLike,
  customCats: unknown[],
): { appliedMinor: number; byCategory: Record<string, number> } {
  if (credits.length === 0) return { appliedMinor: 0, byCategory: {} };
  const buckets: Record<string, number> = {};
  for (const tx of rows) {
    for (const [id, { amount }] of expenseCategoryPortions(
      tx,
      txSplits,
      customCats,
    )) {
      buckets[id] = (buckets[id] ?? 0) + amount;
    }
  }
  const net = applyRefundCreditsToUahBuckets(buckets, credits);
  return { appliedMinor: net.appliedMinor, byCategory: net.appliedMinorByKey };
}

/**
 * Знімає знятість із груп `sum` (гривні): спершу з ключа, у який потрапляє
 * саме повернення (`preferred`, копійки), решту з найбільших груп. Підсумок
 * груп = чисті витрати.
 */
function takeFromGroups(
  groups: Map<string, { sum: number; count: number }>,
  preferred: Map<string, number>,
  appliedMinor: number,
): void {
  let left = appliedMinor;
  const take = (key: string, capMinor: number) => {
    const g = groups.get(key);
    if (!g || left <= 0) return;
    const n = Math.min(Math.round(g.sum * 100), capMinor, left);
    g.sum = (Math.round(g.sum * 100) - n) / 100;
    left -= n;
  };
  for (const [key, cap] of preferred) take(key, cap);
  const bySum = [...groups.entries()].sort((a, b) => b[1].sum - a[1].sum);
  for (const [key] of bySum) take(key, left);
}

// ─── executors ──────────────────────────────────────────────────────────────

export function queryTransactions(
  action: QueryTransactionsAction,
): ChatActionResult {
  const input = action.input;
  const query = normalizeText(input.query);
  const category = normalizeText(input.category);
  const typeFilter = normalizeType(input.type);
  const amount = parseNum(input.amount);
  const tolerance = Math.abs(parseNum(input.amount_tolerance) ?? 0.01);
  const from = isoOrUndef(input.date_from);
  const to = isoOrUndef(input.date_to);
  const limit = clamp(input.limit, 20, 100);

  if (
    !query &&
    !category &&
    !typeFilter &&
    amount === undefined &&
    !from &&
    !to
  ) {
    return "Вкажи хоча б один фільтр: query, category, type, amount або діапазон дат.";
  }

  const customCats = readCustomCats();
  const matched = readQueryTransactions().filter((tx) => {
    if (query) {
      const haystack = normalizeText(
        [tx.id, tx.description, tx.category, tx.type].filter(Boolean).join(" "),
      );
      if (!haystack.includes(query)) return false;
    }
    if (category) {
      // Явний id + резолвнуті id/підпис: фільтр і за «transport», і за
      // «Транспорт» ловить і банківський рядок без власного `category`.
      const resolved = resolveTxCategory(tx, customCats);
      const catText = normalizeText(
        `${tx.category ?? ""} ${resolved.id} ${resolved.label}`,
      );
      if (!catText.includes(category)) return false;
    }
    if (typeFilter && txDirection(tx) !== typeFilter) return false;
    if (
      amount !== undefined &&
      !matchesAmountTolerance(txAmountGrn(tx), amount, tolerance)
    ) {
      return false;
    }
    return withinRange(tx, from, to);
  });

  if (matched.length === 0) return "Операцій за цими фільтрами не знайдено.";

  const total = matched.reduce((sum, tx) => sum + txAmountGrn(tx), 0);
  const shown = matched.slice(0, limit);
  const list = shown
    .map((tx) => {
      const cat = ` · ${categoryLabel(tx, customCats)}`;
      const desc = tx.description ? ` · ${tx.description}` : "";
      return `${tx.id}: ${tx.date || "без дати"} · ${fmtGrnExact(txAmountGrn(tx))} грн${desc}${cat}`;
    })
    .join("; ");
  const more =
    matched.length > shown.length
      ? ` (показано ${shown.length} з ${matched.length})`
      : "";
  return `Знайдено ${matched.length} операц. на суму ${fmtGrnExact(total)} грн${more}: ${list}`;
}

export function aggregateSpending(
  action: AggregateSpendingAction,
): ChatActionResult {
  const input = action.input;
  const groupBy = normalizeGroupBy(input.group_by);
  const direction = normalizeType(input.type) ?? "expense";
  const now = new Date();
  const { year, month } = getKyivDateParts(now);
  const from =
    isoOrUndef(input.date_from) ??
    `${year}-${String(month).padStart(2, "0")}-01`;
  const to = isoOrUndef(input.date_to) ?? getKyivDayKey(now);
  const top = clamp(input.top, 10, 30);

  const customCats = readCustomCats();
  const txSplits = readTxSplits();
  const rows = readStatTransactions().filter(
    (tx) => txDirection(tx) === direction && tx.date >= from && tx.date <= to,
  );

  const dirWord = direction === "income" ? "доходів" : "витрат";
  if (rows.length === 0) {
    return `Немає ${dirWord} за період ${finykRange(from, to)}.`;
  }

  const expenseCategories = direction === "expense" && groupBy === "category";
  const groups = new Map<string, { sum: number; count: number }>();
  const categoryLabels = new Map<string, string>();
  let total = 0;
  for (const tx of rows) {
    const portions = expenseCategories
      ? expenseCategoryPortions(tx, txSplits, customCats)
      : ([
          [
            groupKeyFor(tx, groupBy, customCats),
            { amount: txAmountGrn(tx, txSplits), label: undefined },
          ],
        ] as const);
    const countedLabels = new Set<string>();
    for (const [key, portion] of portions) {
      const label = categoryLabels.get(key) ?? portion.label ?? key;
      if (expenseCategories) categoryLabels.set(key, label);
      const group = groups.get(label) ?? { sum: 0, count: 0 };
      total += portion.amount;
      group.sum += portion.amount;
      if (!countedLabels.has(label)) {
        group.count += 1;
        countedLabels.add(label);
      }
      groups.set(label, group);
    }
  }

  const groupLabel: Record<GroupBy, string> = {
    category: "категоріями",
    day: "днями",
    week: "тижнями",
    month: "місяцями",
    merchant: "мерчантами",
  };
  // Повернення періоду (лише для витрат) зменшують свою категорію, не нижче нуля.
  if (direction === "expense") {
    const credits = readRefundCreditsInRange(from, to);
    const applied = refundAppliedFor(rows, credits, txSplits, customCats);
    if (applied.appliedMinor > 0) {
      total -= applied.appliedMinor / 100;
      if (expenseCategories) {
        for (const [id, minor] of Object.entries(applied.byCategory)) {
          const g = groups.get(categoryLabels.get(id) ?? id);
          if (g) g.sum = Math.max(0, g.sum - minor / 100);
        }
      } else {
        const preferred = new Map<string, number>();
        for (const c of credits) {
          const key = groupKeyFor(
            {
              id: c.txId,
              date: getKyivDayKey(c.timeMs),
              amount: 0,
              description: "",
              source: "bank",
            } as FinykSearchTx,
            groupBy,
            customCats,
          );
          preferred.set(key, (preferred.get(key) ?? 0) + c.amountMinor);
        }
        takeFromGroups(groups, preferred, applied.appliedMinor);
      }
    }
  }

  const sorted = [...groups.entries()]
    .sort((a, b) => b[1].sum - a[1].sum)
    .slice(0, top)
    .map(([label, v]) => `${label}: ${fmtGrnExact(v.sum)} грн (${v.count})`);

  const dirTitle = direction === "income" ? "Дохід" : "Витрати";
  const more = groups.size > sorted.length ? ` з ${groups.size} груп` : "";
  const summary = `${dirTitle} за ${finykRange(from, to)}: ${fmtGrnExact(total)} грн усього (${rows.length} операц.).`;
  if (sorted.length === 0) return summary;
  return `${summary} Розбивка за ${groupLabel[groupBy]}${more}: ${sorted.join("; ")}`;
}

export function comparePeriods(action: ComparePeriodsAction): ChatActionResult {
  const input = action.input;
  const aFrom = isoOrUndef(input.period_a_from);
  const aTo = isoOrUndef(input.period_a_to);
  const bFrom = isoOrUndef(input.period_b_from);
  const bTo = isoOrUndef(input.period_b_to);
  if (!aFrom || !aTo || !bFrom || !bTo) {
    return "Потрібні обидва періоди у форматі YYYY-MM-DD: period_a_from/to і period_b_from/to.";
  }
  const metric = normalizeMetric(input.metric);
  const all = readStatTransactions();
  const txSplits = readTxSplits();

  const measure = (from: string, to: string): number => {
    const inRange = all.filter((tx) => tx.date >= from && tx.date <= to);
    if (metric === "count") return inRange.length;
    const direction: TxDirection = metric === "income" ? "income" : "expense";
    const rows = inRange.filter((tx) => txDirection(tx) === direction);
    const gross = rows.reduce((sum, tx) => sum + txAmountGrn(tx, txSplits), 0);
    if (direction !== "expense") return gross;
    // Витрати періоду мінус знятість повернень цього періоду (по категоріях).
    return (
      gross -
      refundAppliedFor(
        rows,
        readRefundCreditsInRange(from, to),
        txSplits,
        readCustomCats(),
      ).appliedMinor /
        100
    );
  };

  // Різницю та відсоток рахуємо до форматування, у копійках або цілих операціях.
  const scale = metric === "count" ? 1 : 100;
  const a = Math.round(measure(aFrom, aTo) * scale);
  const b = Math.round(measure(bFrom, bTo) * scale);
  const delta = a - b;
  const pct = b === 0 ? null : (delta / b) * 100;
  const formatValue = (value: number) => fmtGrnExact(value / scale);
  const unit = metric === "count" ? "операц." : "грн";
  const metricTitle =
    metric === "count"
      ? "Кількість"
      : metric === "income"
        ? "Дохід"
        : "Витрати";
  const sign = (n: number): string => (n >= 0 ? "+" : "");
  const relative =
    pct === null
      ? ""
      : ` (${sign(pct)}${formatNumberUk(pct, { maximumFractionDigits: 1 })}%)`;
  return `${metricTitle}: A (${aFrom} – ${aTo}) = ${formatValue(a)} ${unit}; B (${bFrom} – ${bTo}) = ${formatValue(b)} ${unit}. Різниця (A − B): ${sign(delta)}${formatValue(delta)} ${unit}${relative}.`;
}

/**
 * Доменний router для read-only query-tools. Повертає `undefined` для
 * нерелевантних дій, щоб `hubChatActions.dispatch` пішов далі по ланцюгу.
 */
export function handleQueryFinykAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "query_transactions":
      return queryTransactions(action as QueryTransactionsAction);
    case "aggregate_spending":
      return aggregateSpending(action as AggregateSpendingAction);
    case "compare_periods":
      return comparePeriods(action as ComparePeriodsAction);
    case "list_finyk_items":
      return listFinykItems(action as ListFinykItemsAction);
    default:
      return undefined;
  }
}
