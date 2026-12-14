import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMonthYear } from "@shared/lib/time/formatDate";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import type {
  Category,
  Transaction,
  TxCategoriesMap,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { withMerchantRuleOverrides } from "@sergeant/finyk-domain/lib/merchantRuleOverrides";
import { useMerchantModelDecisions } from "../../lib/merchantCategoryDecisions";
import { collectRefundCredits } from "@sergeant/finyk-domain/lib/refundCredits";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { TxAccount } from "./Transactions";
import { perfMark, perfEnd } from "@shared/lib/ui/perf";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import { filterToKyivDays, filterToKyivMonth } from "../../lib/monthWindow";
import { useFinykMirrorTransactions } from "../../hooks/useFinykStatTransactions";
import { mergeExpenseCategoryDefinitions } from "../../constants";
import { stripLeadingEmoji } from "../../components/txRowHelpers";
import {
  calcCategorySpent,
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
} from "../../utils";
import {
  DAY_COLLAPSE_KEY,
  isDayFilterKey,
  computeDaySummary,
  dayKeyFromTx,
  findAddedManualExpenseDayKey,
  isDayExpanded,
  readDayCollapse,
  writeDayCollapse,
} from "./transactionsLib";
import { filterTransactionsBySearch } from "./transactionSearch";
import {
  useInitialUrlParams,
  useUrlStateSync,
} from "../../hooks/useUrlStateSync";
import {
  applyTransactionsUrl,
  parseTransactionsUrl,
  transactionsHistoryMode,
  transactionsUrlStateEqual,
  type TransactionsUrlState,
} from "../../lib/transactionsUrlState";
import {
  EMPTY_TX_ADVANCED_FILTERS,
  countActiveAdvancedFilters,
  filterTransactionsByAdvanced,
  type TxAdvancedFilters,
} from "./transactionAdvancedFilters";
import {
  computeMonthSummaries,
  earliestBankDayKey,
  mergeLocalBankTransactions,
} from "./transactionsAllScope";

/**
 * Current Kyiv-local `{ year, month0 }` (month is 0-indexed to match the
 * legacy `Date#getMonth()` shape consumed by `selMonth` state). Called
 * fresh on every read so the comparison stays correct when the user
 * keeps the tab open across midnight / month boundaries. Previously this
 * was `const now = new Date()` at module load, which froze the "current
 * month" at import time (consolidated page-audit § Theme 1 — 05 F6).
 */
function kyivNowMonth(): { year: number; month: number } {
  const parts = getKyivDateParts();
  return { year: parts.year, month: parts.month - 1 };
}

export interface UseTransactionFiltersParams {
  /** Real Monobank transactions for the current month. */
  realTx: Transaction[];
  /** Cached transactions for any historical month. */
  historyTx: Transaction[];
  loadingTx: boolean;
  loadingHistory: boolean;
  manualExpenses: ManualExpense[] | undefined;
  accounts: ReadonlyArray<TxAccount> | undefined;
  hiddenTxIds: string[];
  excludedTxIds: Set<string>;
  txSplits: TxSplitsMap;
  txCategories: TxCategoriesMap;
  /** Явно виключені зі статистики: разом із маркером дають кредит повернення. */
  excludedStatTxIds?: readonly string[] | undefined;
  /**
   * Правила «Завжди так для цього магазину» (2026-10-01). Діють на категорію
   * банківських операцій без явного override-а — у фільтрі, підсумках по
   * категоріях і CSV, тобто там, де список і цифри мусять збігатися з рядком.
   */
  merchantRules?: MerchantRuleIndex | undefined;
  customCategories: Category[] | undefined;
  fetchMonth: (year: number, month: number) => Promise<unknown>;
  /** External-driven category filter (e.g. tap on a category card). */
  categoryFilter: string | null | undefined;
  /** Місяць дрил-дауну разом із `categoryFilter` (`month` 1-based, як в Аналітиці). */
  categoryMonth?: { year: number; month: number } | null | undefined;
  /**
   * Тиждень, рік чи діапазон дрил-дауну з Аналітики (Р5.6 спеки v3), дні
   * `YYYY-MM-DD` включно. Список звужується до цих днів поверх місяця.
   */
  categoryRange?: { fromKey: string; toKey: string } | null | undefined;
  onClearCategoryFilter?: (() => void) | undefined;
  /**
   * URL-driven calendar shortcut (`?date=...`): `"today"` from Overview's
   * «Операції за сьогодні» row, or a concrete `YYYY-MM-DD` Kyiv day key from
   * a tapped `MonthStrip` cell. Anything else is ignored.
   */
  dayFilter?: string | null | undefined;
  /** Нотатки й теги за id операції: джерела текстового пошуку (Ф-2 а). */
  txNotes?: Readonly<Record<string, string | undefined>> | undefined;
  txTags?: Readonly<Record<string, readonly string[]>> | undefined;
}

/**
 * State + derived data for the Transactions page:
 *   - month picker (`selMonth`, `goMonth`, `monthLabel`)
 *   - filter pill state (`filter`, `setFilter`) with external override
 *   - hidden-rows toggle (`showHidden`)
 *   - merged active list (`activeTx` = real OR history + manual expenses)
 *   - filtered + sorted list (`filtered`)
 *   - day grouping + per-day summary (`groupedByDate`, `daySummaries`)
 *   - day collapse/expand state synced across tabs
 *   - flat list + group counts for the virtualized renderer
 *   - category-spend list for the filter chip strip
 *
 * Returning a plain object keeps the shell's call-site flat — callers
 * can destructure exactly the slices they need without re-deriving any
 * of these aggregates.
 */
export function useTransactionFilters({
  realTx,
  historyTx,
  loadingTx,
  loadingHistory,
  manualExpenses,
  accounts,
  hiddenTxIds,
  excludedTxIds,
  excludedStatTxIds,
  txSplits,
  txCategories,
  merchantRules,
  customCategories,
  fetchMonth,
  categoryFilter,
  categoryMonth,
  categoryRange,
  onClearCategoryFilter,
  dayFilter,
  txNotes,
  txTags,
}: UseTransactionFiltersParams) {
  // Місяць, пошук, вкладка-фільтр, «приховані» і фільтри аркуша переживають
  // розмонтування сторінки (зміна вкладки, «Назад»): стартують з параметрів
  // URL і дзеркаляться в них нижче (`useUrlStateSync`). Поза роутером —
  // порожній URL і поведінка як раніше.
  const initialParams = useInitialUrlParams();
  // `?f=` приймаємо лише для вбудованих вкладок і відомих категорій
  // (включно з власними): невідоме значення лишило б порожній список без
  // жодної активної вкладки.
  const isKnownCategory = (id: string) =>
    mergeExpenseCategoryDefinitions(customCategories).some((c) => c.id === id);
  const [initialUrl] = useState(() =>
    parseTransactionsUrl(initialParams, kyivNowMonth(), isKnownCategory),
  );
  const [filter, setFilter] = useState(initialUrl.filter);
  // Ф-2 (а): запит живе, поки відкриті «Операції», і переживає зміну місяця:
  // гортати місяці з тим самим «сільпо» і є спосіб знайти давню оплату.
  // Скидається кнопкою очищення або виходом зі сторінки (unmount).
  const [searchQuery, setSearchQueryRaw] = useState(initialUrl.query);
  // IW1: «Шукати в усіх місяцях» (`scope=all`) живе, поки є запит: очищення
  // поля повертає список до відкритого місяця, а не лишає всю історію.
  const [scope, setScope] = useState(initialUrl.scope);
  const setSearchQuery = useCallback((next: string) => {
    setSearchQueryRaw(next);
    if (next.trim() === "") setScope("month");
  }, []);
  // Ф-2 (б): аркуш «Фільтри» (сума, рахунок, тег) живе за тим самим
  // правилом, що й пошук: переживає зміну місяця, скидається явно.
  const [advancedFilters, setAdvancedFilters] = useState<TxAdvancedFilters>(
    initialUrl.advanced,
  );
  const [rangeFilter, setRangeFilter] = useState<{
    fromKey: string;
    toKey: string;
  } | null>(initialUrl.range);
  const [showHidden, setShowHidden] = useState(initialUrl.showHidden);
  const [selMonth, setSelMonth] = useState(initialUrl.month);

  // Який місяць уже запросили `goMonth` чи дрил-даун (ключ `рік-місяць0`).
  const fetchedMonthRef = useRef<string | null>(null);
  const urlState = useMemo<TransactionsUrlState>(
    () => ({
      month: selMonth,
      query: searchQuery,
      filter,
      range: rangeFilter,
      showHidden,
      advanced: advancedFilters,
      scope,
    }),
    [
      selMonth,
      searchQuery,
      filter,
      rangeFilter,
      showHidden,
      advancedFilters,
      scope,
    ],
  );
  useUrlStateSync<TransactionsUrlState>({
    state: urlState,
    setState: (next) => {
      setSelMonth(next.month);
      setSearchQueryRaw(next.query);
      setScope(next.scope);
      setFilter(next.filter);
      setShowHidden(next.showHidden);
      setAdvancedFilters(next.advanced);
      // Діапазон дрил-дауну теж у URL (`from`/`to`): «Назад» і reload
      // повертають той самий зріз.
      setRangeFilter(next.range);
    },
    parse: (params) =>
      parseTransactionsUrl(params, kyivNowMonth(), isKnownCategory),
    apply: (params, state) =>
      applyTransactionsUrl(params, state, kyivNowMonth()),
    equal: transactionsUrlStateEqual,
    historyMode: transactionsHistoryMode,
  });

  /*
    AI-CONTEXT: `categoryFilter` — ОДНОРАЗОВА передача з Аналітики, а не
    другий стан фільтра. Доти було навпаки: `effectiveFilter` читався як
    `categoryFilter ?? filter`, а ефект нижче проп гасив, нікуди його не
    записавши. Тобто значення жило один рендер і зникало — дрил-даун
    фізично не міг спрацювати, і саме тому `setCategoryFilter` ніде не
    викликався зі значенням.

    Підхоплюємо в РЕНДЕРІ, а не в ефекті (`react-hooks/set-state-in-effect`
    і документований React-патерн «adjusting state when a prop changes»):
    ефект дав би зайвий кадр зі старим фільтром, і на дрил-дауні цей кадр
    показував би повний список.

    `seenCategoryFilter` мусить скидатись і на `null` теж — інакше другий
    прихід у ТУ САМУ категорію дорівнював би попередньому й нічого б не
    зробив.
  */
  // AI-DANGER: нормалізація `undefined → null` обовʼязкова. Проп
  // необовʼязковий, тож без неї порівняння `undefined !== null` істинне на
  // КОЖНОМУ рендері — і це не теоретично: перша версія цього коду дала
  // «Too many re-renders» у 24 тестах.
  const incomingCategory = categoryFilter ?? null;
  const [seenCategoryFilter, setSeenCategoryFilter] = useState<string | null>(
    null,
  );
  if (incomingCategory !== seenCategoryFilter) {
    setSeenCategoryFilter(incomingCategory);
    if (incomingCategory) {
      setFilter(incomingCategory);
      setRangeFilter(categoryRange ?? null);
      // Дрил-даун несе місяць Аналітики: без цього список стартував би на
      // поточному й категорія за минулий місяць показувала б порожньо.
      // Майбутній місяць (кінець «Року» поточного року) обрізаємо до
      // поточного: інакше в URL потрапив би `m`, який розбір відкидає.
      if (categoryMonth) {
        const now = kyivNowMonth();
        const y = categoryMonth.year;
        const m0 = categoryMonth.month - 1;
        const isFuture = y > now.year || (y === now.year && m0 > now.month);
        setSelMonth(isFuture ? now : { year: y, month: m0 });
      }
    }
  }

  // Гасимо одноразовий проп у власника, щоб він не «прилипав» до сторінки.
  useEffect(() => {
    if (!categoryFilter) return;
    if (categoryMonth) {
      const now = kyivNowMonth();
      const m0 = categoryMonth.month - 1;
      const isCurrent = categoryMonth.year === now.year && m0 === now.month;
      const isFuture =
        categoryMonth.year > now.year ||
        (categoryMonth.year === now.year && m0 > now.month);
      if (!isCurrent && !isFuture) {
        // Fire-and-forget, як у `goMonth`: відмова моно лишає порожній стан.
        fetchedMonthRef.current = `${categoryMonth.year}-${categoryMonth.month - 1}`;
        fetchMonth(categoryMonth.year, categoryMonth.month - 1).catch(() => {});
      }
    }
    onClearCategoryFilter?.();
  }, [categoryFilter, categoryMonth, fetchMonth, onClearCategoryFilter]);

  // Місяць із URL (відкрили «Операції» на `?m=…`, «Назад» з іншої вкладки):
  // `goMonth` тут не проходив, тож історію для нього підтягуємо окремо. Ключ
  // уже завантаженого `goMonth`-ом чи дрил-дауном не вантажимо вдруге.
  useEffect(() => {
    const now = kyivNowMonth();
    if (selMonth.year === now.year && selMonth.month === now.month) {
      fetchedMonthRef.current = null;
      return;
    }
    const key = `${selMonth.year}-${selMonth.month}`;
    if (fetchedMonthRef.current === key) return;
    fetchedMonthRef.current = key;
    fetchMonth(selMonth.year, selMonth.month).catch(() => {});
  }, [selMonth.year, selMonth.month, fetchMonth]);

  // Єдине джерело правди — власний стан. Після підхоплення вище проп уже
  // нічого не перекриває.
  const effectiveFilter = filter;

  const { year: kyivNowY, month: kyivNowM } = kyivNowMonth();
  const isCurrentMonth =
    selMonth.year === kyivNowY && selMonth.month === kyivNowM;

  // AI-CONTEXT: межі місяця — Київ (ADR-0078: фінансові періоди рахуються за
  // Kyiv, як в Аналітиці й у `fetchMonth`), для банку і ручних витрат разом.
  // Особистий день-ключ запису лишається device-local, але ПРИНАЛЕЖНІСТЬ до
  // місяця — це період, а не доба.
  const monthKey = `${selMonth.year}-${String(selMonth.month + 1).padStart(2, "0")}`;

  // Режим «усі місяці»: без місяця, поки не задано діапазон (діапазон звужує).
  const allScope = scope === "all" && !rangeFilter;

  const allManualTxs = useMemo(
    () => (manualExpenses || []).map((e) => manualExpenseToTransaction(e)),
    [manualExpenses],
  );
  const manualExpenseTxs = useMemo(() => {
    const all = allManualTxs;
    if (allScope) return all;
    return rangeFilter
      ? filterToKyivDays(all, rangeFilter.fromKey, rangeFilter.toKey)
      : filterToKyivMonth(all, monthKey);
  }, [allManualTxs, monthKey, rangeFilter, allScope]);

  // Діапазон може зачепити кілька місяців, а `historyTx` тримає лише
  // останній. Аналітика, з якої прийшов дрил-даун, уже записала кожен
  // місяць періоду в SQLite-дзеркало, тож діапазон читається звідти.
  const mirrorTx = useFinykMirrorTransactions();
  const rangeBankTxs = useMemo(() => {
    if (!rangeFilter) return null;
    const byId = new Map<string, Transaction>();
    for (const tx of [...mirrorTx, ...historyTx, ...realTx])
      byId.set(tx.id, tx);
    return filterToKyivDays(
      [...byId.values()],
      rangeFilter.fromKey,
      rangeFilter.toKey,
    );
  }, [rangeFilter, mirrorTx, historyTx, realTx]);

  // The bank-side slice can carry rows outside `selMonth`: the read-overlay
  // in `useMonobankWebhook` falls back to the full SQLite mirror on a cold
  // start, and `historyTx` keeps the last fetched month while a new fetch is
  // in flight. Clamp to the selected month so the rendered rows always match
  // `monthLabel` instead of leaking adjacent-month groups under the header.
  const monthBankTxs = useMemo(
    () =>
      allScope
        ? mergeLocalBankTransactions(mirrorTx, historyTx, realTx)
        : (rangeBankTxs ??
          filterToKyivMonth(isCurrentMonth ? realTx : historyTx, monthKey)),
    [
      allScope,
      mirrorTx,
      rangeBankTxs,
      isCurrentMonth,
      realTx,
      historyTx,
      monthKey,
    ],
  );

  const activeTx = useMemo(
    () => [...monthBankTxs, ...manualExpenseTxs],
    [monthBankTxs, manualExpenseTxs],
  );
  // Усі локальні операції (банк із дзеркала й памʼяті сторінки + ручні): з них
  // шукаємо пару для пропозицій повернень, бо витрата могла бути торік.
  const poolTx = useMemo(
    () =>
      allScope
        ? activeTx
        : [
            ...mergeLocalBankTransactions(mirrorTx, historyTx, realTx),
            ...allManualTxs,
          ],
    [allScope, activeTx, mirrorTx, historyTx, realTx, allManualTxs],
  );
  const activeLoading = allScope
    ? loadingTx && activeTx.length === 0
    : isCurrentMonth
      ? loadingTx
      : loadingHistory;

  // "Місяць порожній, але дані взагалі є" — окремий стан від "даних немає".
  // Без нього перший день нового місяця виглядав як повний втрата даних:
  // список чистий, а зверху висить first-run-хіро «Куди йдуть твої гроші?
  // Додай першу витрату… Підключи Monobank» — при підключеному банку і
  // повній історії за попередні місяці (звіт founder-а 2026-07-31,
  // 1 серпня 01:47). Джерела беремо ДО клампу по місяцю: `realTx` через
  // mirror-overlay тримає всю історію, `historyTx` — останній підвантажений
  // місяць, `manualExpenses` — усі ручні записи.
  const hasTransactionsOutsideMonth =
    activeTx.length === 0 &&
    (realTx.length > 0 ||
      historyTx.length > 0 ||
      (manualExpenses?.length ?? 0) > 0);

  // useCallback — `goMonth` підвʼязаний до двох кнопок навігації місяцями;
  // стабільний handler уникає створення нових замикань на кожен рендер.
  const goMonth = useCallback(
    (delta: number) => {
      setRangeFilter(null);
      setSelMonth((prev) => {
        let m = prev.month + delta;
        let y = prev.year;
        if (m < 0) {
          m = 11;
          y--;
        }
        if (m > 11) {
          m = 0;
          y++;
        }
        const todayKyiv = kyivNowMonth();
        if (!(y === todayKyiv.year && m === todayKyiv.month))
        // Fire-and-forget: `fetchMonth` may reject (e.g. when monobank
        // is disconnected). The page degrades gracefully to its empty
        // state, so we just swallow the rejection here to keep the
        // unhandled-rejection logs clean.
        {
          fetchedMonthRef.current = `${y}-${m}`;
          fetchMonth(y, m).catch(() => {});
        }
        return { year: y, month: m };
      });
    },
    [fetchMonth, setSelMonth],
  );

  // TXT-7 (аудит 2026-09): велика літера в коді, не CSS `capitalize` —
  // інакше «р.» стає «Р.».
  const monthLabel = formatMonthYear(
    new Date(selMonth.year, selMonth.month, 1),
    { capitalize: true },
  );

  // Аркуш вибору місяця: рік назад від поточного (Київ), або глибше, якщо
  // обраний місяць старший.
  const monthsBack =
    (kyivNowY - selMonth.year) * 12 + (kyivNowM - selMonth.month);
  const recentMonths = useMemo(
    () =>
      Array.from({ length: Math.max(12, monthsBack + 1) }, (_, i) =>
        formatMonthYear(new Date(kyivNowY, kyivNowM - i, 1), {
          capitalize: true,
        }),
      ),
    [kyivNowY, kyivNowM, monthsBack],
  );

  const creditAccIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of accounts || []) {
      if ((a.creditLimit ?? 0) > 0 && typeof a.id === "string") {
        ids.add(a.id);
      }
    }
    return ids;
  }, [accounts]);

  const hiddenTxIdSet = useMemo(
    () => new Set(hiddenTxIds || []),
    [hiddenTxIds],
  );

  // Явні override-и + виведене правилами. ЛИШЕ для читання (фільтр, підсумки
  // по категоріях, CSV): у запис ця мапа не йде, див. `merchantRuleOverrides`.
  const modelDecisions = useMerchantModelDecisions();
  const effectiveTxCategories = useMemo(
    () =>
      withMerchantRuleOverrides(
        activeTx,
        txCategories,
        merchantRules,
        customCategories ?? [],
        modelDecisions,
      ),
    [activeTx, txCategories, merchantRules, customCategories, modelDecisions],
  );

  const getEffectiveCat = useCallback(
    (t: Transaction) =>
      t.amount > 0
        ? getIncomeCategoryForTransaction(t, effectiveTxCategories[t.id])
        : getExpenseCategoryForTransaction(
            t,
            effectiveTxCategories[t.id],
            customCategories,
          ),
    [effectiveTxCategories, customCategories],
  );

  const statTx = useMemo(
    () => activeTx.filter((t) => !excludedTxIds.has(t.id)),
    [activeTx, excludedTxIds],
  );
  // Підтверджені повернення, чиї операції є в цьому вигляді: чип категорії
  // показує те саме нетто, що кільце й герой (2026-11-29).
  const refundCredits = useMemo(
    () =>
      collectRefundCredits({
        transactions: activeTx,
        txCategories,
        excludedStatTxIds,
        hiddenTxIds,
      }),
    [activeTx, txCategories, excludedStatTxIds, hiddenTxIds],
  );
  const catSpends = useMemo(
    () =>
      mergeExpenseCategoryDefinitions(customCategories)
        .filter((c) => c.id !== "income")
        .map((cat) => ({
          ...cat,
          spent: calcCategorySpent(
            statTx,
            cat.id,
            effectiveTxCategories,
            txSplits,
            customCategories,
            refundCredits,
          ),
        }))
        .filter((c) => c.spent > 0)
        .sort((a, b) => b.spent - a.spent),
    [statTx, txSplits, effectiveTxCategories, customCategories, refundCredits],
  );

  /**
   * Підпис активної категорії для знімного чипа у смузі фільтрів.
   *
   * AI-DANGER: береться з ПОВНОГО списку категорій, а не з `catSpends` —
   * той відфільтрований по `spent > 0`, і категорія, у якої цього місяця
   * витрат немає, лишилась би взагалі без імені. А саме в такий стан і
   * потрапляє людина, коли прийшла з Аналітики за інший місяць.
   */
  const activeCategoryLabel = useMemo(() => {
    if (effectiveFilter === "all") return null;
    if (["expense", "income", "credit"].includes(effectiveFilter)) return null;
    const cat = mergeExpenseCategoryDefinitions(customCategories).find(
      (c) => c.id === effectiveFilter,
    );
    if (!cat) return null;
    // Прибираємо лише емодзі на початку: вбудовані підписи чисті від нього
    // з 2026-08-21, і різання до першого пробілу робило з «Кафе та
    // ресторани» «та ресторани».
    return stripLeadingEmoji(cat.label);
  }, [effectiveFilter, customCategories]);

  const txsToShow = useMemo(
    () =>
      showHidden ? activeTx : activeTx.filter((t) => !hiddenTxIdSet.has(t.id)),
    [activeTx, hiddenTxIdSet, showHidden],
  );

  const sortedTxs = useMemo(() => {
    const m = perfMark("finyk:tx:sort");
    const next = [...txsToShow].sort((a, b) => (b.time || 0) - (a.time || 0));
    perfEnd(m, { n: next.length });
    return next;
  }, [txsToShow]);

  const kyivNow = useKyivDayNow();
  const searchedTx = useMemo(() => {
    void kyivNow;
    const m = perfMark("finyk:tx:filter");
    // `dayFilter` accepts the `"today"` shortcut (resolved fresh, not
    // cached — the Kyiv day can roll over while the tab is open) or a
    // concrete `YYYY-MM-DD` Kyiv day key from a `MonthStrip` cell tap. An
    // unrecognised value (stale/garbled URL) is ignored, not treated as
    // "match nothing".
    const dayFilterKey =
      dayFilter === "today"
        ? getKyivDayKey()
        : dayFilter && isDayFilterKey(dayFilter)
          ? dayFilter
          : null;
    const res = sortedTxs.filter((t) => {
      if (dayFilterKey) {
        const timeMs = txTimeMs(t.time);
        if (!Number.isFinite(timeMs) || timeMs <= 0) return false;
        if (getKyivDayKey(timeMs) !== dayFilterKey) return false;
      }
      if (effectiveFilter === "all") return true;
      if (effectiveFilter === "income") return t.amount > 0;
      if (effectiveFilter === "expense") return t.amount < 0;
      if (effectiveFilter === "credit")
        return (
          typeof t._accountId === "string" && creditAccIds.has(t._accountId)
        );
      return getEffectiveCat(t).id === effectiveFilter;
    });
    // Пошук поверх вкладки-фільтра: логічне «і».
    const searched = filterTransactionsBySearch(res, searchQuery, {
      notes: txNotes,
      tags: txTags,
    });
    perfEnd(m, { n: searched.length });
    return searched;
  }, [
    sortedTxs,
    effectiveFilter,
    creditAccIds,
    getEffectiveCat,
    dayFilter,
    kyivNow,
    searchQuery,
    txNotes,
    txTags,
  ]);
  // Аркуш «Фільтри» поверх пошуку: теж «і». `searchedTx` окремо, бо аркуш
  // рахує з нього, скільки операцій покаже чернетка фільтрів.
  const filtered = useMemo(
    () => filterTransactionsByAdvanced(searchedTx, advancedFilters, txTags),
    [searchedTx, advancedFilters, txTags],
  );
  const searchActive = searchQuery.trim() !== "";
  const advancedActive = countActiveAdvancedFilters(advancedFilters) > 0;

  const groupedByDate = useMemo(() => {
    const m = perfMark("finyk:tx:groupByDate");
    const groups: { key: string; items: Transaction[] }[] = [];
    for (const t of filtered) {
      const k = dayKeyFromTx(t.time);
      const last = groups[groups.length - 1];
      if (last && last.key === k) last.items.push(t);
      else groups.push({ key: k, items: [t] });
    }
    perfEnd(m, { groups: groups.length });
    return groups;
  }, [filtered]);

  // Режим «усі місяці»: підсумок на місяць і межа локальної історії банку.
  const monthSummaries = useMemo(
    () =>
      allScope
        ? computeMonthSummaries(groupedByDate, { excludedTxIds, txSplits })
        : null,
    [allScope, groupedByDate, excludedTxIds, txSplits],
  );
  const loadedFromDayKey = useMemo(
    () => (allScope ? earliestBankDayKey(activeTx) : null),
    [allScope, activeTx],
  );

  // Per-day totals (signed amount in cents, item count). Внутрішні
  // перекази та явно виключені з статистики транзакції НЕ йдуть у
  // `total` — інакше header-суми розходяться з «Підсумком місяця» і
  // перекази тихо рахуються як дохід (див. issue про «++15 403,58₴»).
  const daySummaries = useMemo(() => {
    const map: Record<string, ReturnType<typeof computeDaySummary>> = {};
    for (const g of groupedByDate) {
      map[g.key] = computeDaySummary(g.items, { excludedTxIds, txSplits });
    }
    return map;
  }, [groupedByDate, excludedTxIds, txSplits]);

  // Day collapse/expand state. Persisted as a sparse override map:
  // absence → collapsed, крім «Сьогодні» (`isDayExpanded`).
  // Explicit boolean overrides the default and survives across sessions.
  const [todayDayKey] = useState(() =>
    dayKeyFromTx(Math.floor(Date.now() / 1000)),
  );
  const [dayOverrides, setDayOverrides] = useState(() => readDayCollapse());

  // Sync with other tabs: another Finyk tab toggling the same day should
  // immediately reflect here, matching how the rest of the module treats
  // localStorage as the single source of truth.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== DAY_COLLAPSE_KEY) return;
      const next = readDayCollapse();
      // Diff before committing — a cross-tab event that doesn't actually
      // change our overrides shouldn't force a re-render (page-audit-05 F18).
      setDayOverrides((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggleDay = useCallback(
    (key: string) => {
      setDayOverrides((prev) => {
        const expanded = isDayExpanded(prev, key, todayDayKey);
        const next = { ...prev, [key]: !expanded };
        writeDayCollapse(next);
        return next;
      });
    },
    [todayDayKey],
  );

  // B6 · Щойно доданий ручний запис не має «зникати» у згорнутій групі.
  // Дні лишаються згорнутими за замовчуванням (inbox-style — свідоме
  // рішення нижче), але саме день створеного запису розгортаємо, щоб
  // людина побачила свою транзакцію одразу після тосту «Витрату додано».
  //
  // Чому тут, а не в місці збереження (`FinykApp` → `ManualExpenseSheet`):
  // стан розгортання живе в цьому хуці, тож ефект дивиться на прихід
  // нового запису в `manualExpenses` і покриває будь-яке джерело
  // додавання (FAB-шит, quick-add, HubChat) без прокидання коллбеків
  // через три файли.
  //
  // Розгортаємо день САМОЇ транзакції (у формі є «Не сьогодні? Змінити
  // дату»), а не сьогоднішній, і через той самий `dayOverrides` /
  // `writeDayCollapse` — стан переживає перезавантаження, а наступний
  // тап користувача по хедеру знову згортає день (ручний override
  // перемагає, бо ефект спрацьовує лише на НОВИЙ id).
  const knownManualExpenseIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const list = manualExpenses ?? [];
    const known = knownManualExpenseIdsRef.current;
    knownManualExpenseIdsRef.current = new Set(list.map((e) => e.id));
    // Перший прогін — лише baseline: список, з яким екран змонтувався,
    // не є «щойно доданим».
    if (!known) return;
    const dayKey = findAddedManualExpenseDayKey(known, list);
    if (!dayKey) return;
    setDayOverrides((prev) => {
      if (prev[dayKey]) return prev;
      const next = { ...prev, [dayKey]: true };
      writeDayCollapse(next);
      return next;
    });
  }, [manualExpenses]);

  // Фільтр-чіпи (Витрати/Доходи/Кредитна/Борг) більше не форсять
  // розгортання — користувач явно хотів, щоб згортання працювало
  // навіть під активним фільтром (inbox-style). `groupedByDate` уже
  // обчислено з відфільтрованого `filtered`, тож у згорнутій групі
  // лічильник під датою показує кількість саме *відфільтрованих*
  // транзакцій — нічого не зникає, все одно тап розгортає.
  const collapsedKeys = useMemo(() => {
    const s = new Set<string>();
    // Під пошуком чи фільтрами аркуша дні зі збігами розгорнуті: інакше
    // знайдене ховалось би в згорнутому заголовку. Overrides не чіпаємо, тож
    // після очищення згортання повертається таким, яким людина його лишила.
    if (searchActive || advancedActive) return s;
    for (const g of groupedByDate) {
      if (!isDayExpanded(dayOverrides, g.key, todayDayKey)) s.add(g.key);
    }
    return s;
  }, [groupedByDate, dayOverrides, todayDayKey, searchActive, advancedActive]);

  const groupCounts = useMemo(
    () =>
      groupedByDate.map((g) => (collapsedKeys.has(g.key) ? 0 : g.items.length)),
    [groupedByDate, collapsedKeys],
  );

  // GroupedVirtuoso передає глобальний (плоский) індекс — будуємо плоский масив
  const flatItems = useMemo(
    () =>
      groupedByDate.flatMap((g) => (collapsedKeys.has(g.key) ? [] : g.items)),
    [groupedByDate, collapsedKeys],
  );

  return {
    // month + filter state
    filter: effectiveFilter,
    setFilter,
    showHidden,
    setShowHidden,
    selMonth,
    isCurrentMonth,
    goMonth,
    monthLabel,
    // Пропи перемикача місяця в `TransactionsHeader` одним обʼєктом.
    monthNav: { monthLabel, isCurrentMonth, goMonth, monthsBack, recentMonths },
    rangeFilter,
    setRangeFilter,
    clearRangeFilter: () => setRangeFilter(null),
    scope,
    allScope,
    setScope,
    monthSummaries,
    loadedFromDayKey,
    poolTx,
    searchQuery,
    setSearchQuery,
    searchActive,
    advancedFilters,
    setAdvancedFilters,
    advancedActive,
    clearAdvancedFilters: () => setAdvancedFilters(EMPTY_TX_ADVANCED_FILTERS),
    searchedTx,
    // derived
    activeTx,
    activeLoading,
    hasTransactionsOutsideMonth,
    creditAccIds,
    hiddenTxIdSet,
    catSpends,
    activeCategoryLabel,
    // Резолвер ефективної категорії віддається назовні заради CSV-експорту
    // (`exportTransactionsCsv`): у файл мусить їхати та сама категорія, що
    // намальована в рядку, включно з ручним перевизначенням користувача.
    getEffectiveCat,
    filtered,
    groupedByDate,
    daySummaries,
    collapsedKeys,
    groupCounts,
    flatItems,
    toggleDay,
  };
}
