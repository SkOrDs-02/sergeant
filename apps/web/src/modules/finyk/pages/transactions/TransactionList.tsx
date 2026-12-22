import { FinykContentEnd } from "../../components/FinykAddAction";
import { messages } from "@shared/i18n";
import { txEpochMs } from "../../lib/monthWindow";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { useCallback, useState, useMemo, type ReactNode } from "react";
import { VirtualList } from "@shared/components/ui/VirtualList";
import { TxListItem } from "../../components/TxListItem";
import type { TxRowTx } from "../../components/TxRow";
import {
  SkeletonText,
  SkeletonTransactionRow,
} from "@shared/components/ui/Skeleton";
import { Button } from "@shared/components/ui/Button";
import { EmptyState, ModuleEmptyState } from "@shared/components/ui/EmptyState";
import { PullToRefresh } from "@shared/components/ui/PullToRefresh";
import {
  DataState,
  type DataStateQueryLike,
} from "@shared/components/ui/DataState";
import { useCloudPullPending } from "@shared/hooks/useCloudPullPending";
import { cn } from "@shared/lib/ui/cn";
import { TransactionDayHeader } from "./TransactionDayHeader";
import { TransactionMonthHeader } from "./TransactionMonthHeader";
import type { computeDaySummary, DaySummary } from "./transactionsLib";
import type {
  Transaction,
  TxCategoriesMap,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { CustomCategoryInput } from "@sergeant/finyk-domain/constants";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { TxAccount } from "./Transactions";

/** Стабільне посилання: `?? []` у пропсі `memo(TxListItem)` ламало б мемоізацію. */
const NO_ACCOUNTS: readonly TxAccount[] = [];

/** Typical rendered height of one `TxListItem` row, in px. */
const ROW_HEIGHT_PX = 64;

/** Typical rendered height of a `TransactionMonthHeader` row, in px. */
const MONTH_HEADER_HEIGHT_PX = 40;

/** Typical rendered height of a `TransactionDayHeader` row, in px. */
const HEADER_HEIGHT_PX = 48;

/**
 * 1px-tall filler returned when a row index is briefly out of range
 * (e.g. mid-mutation, before the new counts/items propagate). A non-zero,
 * visually-empty filler keeps the measurement valid.
 */
function ListPlaceholder() {
  return <div aria-hidden className="h-px" />;
}

/**
 * #13 (Hybrid 1) — one virtualized row's slice of a per-day "paper" card.
 *
 * The card is border-less: every slice shares the same `bg-panel` surface so
 * flush neighbours read as one continuous panel, while the transparent
 * bottom gap (`pb`) on the group's last slice lets the page background show
 * through and separates days. Only the group's outer corners are rounded —
 * interior corners sit panel-on-panel and stay invisible, which also sidesteps
 * the rounded corners `SwipeToAction` paints on every row.
 *
 * `inset` draws the hairline divider between rows, indented past the category
 * icon so it aligns with the description text (replaces the old zebra bands).
 */
function DayCardShell({
  stackPosition,
  today = false,
  inset = false,
  children,
}: {
  /**
   * Позиція слайсу в стосі дня: визначає, які кути панелі скруглені.
   */
  stackPosition: "top" | "middle" | "bottom" | "single";
  today?: boolean;
  inset?: boolean;
  children: ReactNode;
}) {
  const groupEnd = stackPosition === "bottom" || stackPosition === "single";
  const roundTop = stackPosition === "top" || stackPosition === "single";
  const roundBottom = stackPosition === "bottom" || stackPosition === "single";
  return (
    <div className={cn(groupEnd && "pb-2.5")}>
      {/* Мова H: день операцій - панель; верх і низ стосу дня скруглені. */}
      <div
        className={cn(
          today ? "bg-finyk-tint" : "bg-panel",
          roundTop && "rounded-t-panel",
          roundBottom && "rounded-b-panel",
        )}
      >
        {inset && <div aria-hidden className="mx-3 border-t border-line" />}
        {children}
      </div>
    </div>
  );
}

/** Discriminated union for the flat render list fed to `VirtualList`. */
type RenderRow =
  | { kind: "month"; monthKey: string }
  | { kind: "header"; groupIndex: number; key: string; standalone: boolean }
  | {
      kind: "item";
      flatIndex: number;
      tx: Transaction;
      firstInGroup: boolean;
      lastInGroup: boolean;
    };

export interface TransactionListProps {
  /** Whether the underlying month is still loading (real or history). */
  loading: boolean;
  /** All-month list (incl. hidden) — used to decide whether to render the
   * skeleton block or the empty state. */
  activeTx: Transaction[];
  /**
   * Selected month has no rows, but the user does have transactions in other
   * months. Switches the empty slot from the first-run onboarding hero to a
   * month-scoped "цього місяця ще порожньо" state.
   */
  hasTransactionsOutsideMonth?: boolean;
  /** Human month label ("серпень 2026") for the month-scoped empty state. */
  monthLabel?: string;
  /** Jump one month back from the month-scoped empty state. */
  onGoPreviousMonth?: (() => void) | undefined;
  /** Filtered + sorted list of transactions to render in the virtual list. */
  filtered: Transaction[];
  /** Virtual list group spec — one entry per visible day. */
  groupedByDate: { key: string; items: Transaction[] }[];
  groupCounts: number[];
  flatItems: Transaction[];
  collapsedKeys: Set<string>;
  daySummaries: Record<string, ReturnType<typeof computeDaySummary>>;
  /**
   * Режим «Шукати в усіх місяцях»: підсумок на місяць за ключем `YYYY-MM`.
   * Задано, коли список по всій локальній історії, і тоді над першим днем
   * кожного місяця стоїть заголовок місяця.
   */
  monthSummaries?: Record<string, DaySummary> | null | undefined;
  showBalance: boolean;
  toggleDay: (key: string) => void;
  // Row props pass-through:
  selectMode: boolean;
  selectedIds: Set<string>;
  hiddenTxIdSet: Set<string>;
  /**
   * «Не враховувати у статистиці» (`finyk_excluded_stat_txs`, PR-F4
   * founder-UX audit 2026-09-13) — окремо від `hiddenTxIdSet`, бо
   * виключена зі статистики транзакція лишається у звичайному списку,
   * на відміну від прихованої. Рядок несе видимий маркер через
   * `TxRowMetaChips`, інакше пакетна дія міняє підсумки Огляду й
   * Аналітики без жодного сліду в самому списку.
   */
  excludedStatTxIdSet: Set<string>;
  /**
   * Ноги скасованих платежів («Скасування. …»): рядок несе слово
   * «скасовано» замість «не в статистиці» (`TxRowMetaChips`).
   */
  cancelledTxIdSet?: ReadonlySet<string> | undefined;
  /** Явні override-и користувача (НЕ ефективна мапа з правилами). */
  txCategories: TxCategoriesMap;
  /** Правила «Завжди так для цього магазину» — рядок малює їхню категорію. */
  merchantRules?: MerchantRuleIndex | undefined;
  txSplits: TxSplitsMap;
  /** User's own free-text annotation per bank transaction. */
  txNotes?: Record<string, string | undefined> | undefined;
  accounts: ReadonlyArray<TxAccount> | undefined;
  customCategories: CustomCategoryInput[] | undefined;
  /** `useFinykReceiptLinks().hasReceipt` — device-local drill-down
   * indicator (спека § Розгортка). Optional so existing test call-sites
   * that don't care about receipts keep compiling. */
  hasReceipt?: ((txId: string) => boolean) | undefined;
  onToggleSelect: (id: string) => void;
  onSwipeHideTx: (id: string) => void;
  onSwipeDeleteManual: (tx: Transaction) => void;
  /** Row tap opens the canonical editor for either transaction source. */
  onRepeatExpense?: ((manualId: string) => void) | undefined;
  onOpenTransaction: (tx: Transaction) => void;
  /** Bottom-of-list "still loading…" text shown when refreshing a non-
   * empty list. */
  trailing?: ReactNode;
  /** Sticky controls block rendered above the virtualized list. */
  header?: ReactNode;
  /** Auxiliary footer (e.g. batch toolbar) rendered as a sibling to the
   * scroll container so it floats over the page chrome. */
  footer?: ReactNode;
  /**
   * Callback for the iOS-style pull-to-refresh gesture. When provided,
   * the scroll container hosts the gesture and the indicator. The
   * promise should resolve when the underlying data has finished
   * refetching so the spinner unwinds at the right moment.
   */
  onRefresh?: () => Promise<void> | void;
  /**
   * Порожній стан під активним пошуком (Ф-2 а): «Нічого не знайдено» з дією
   * очистити запит. Діє лише коли місяць не порожній (`activeTx` є).
   */
  searchEmpty?: ReactNode;
  /** Провал жесту оновлення (хмарний пул відхилено): тост із «Повторити». */
  onRefreshError?: ((err: unknown) => void) | undefined;
  /**
   * Відкриває підключення Monobank. Показує кнопку в порожньому стані, де
   * текст каже «підключи Monobank» (рішення власника 2026-11-29).
   */
  onConnectBank?: (() => void) | undefined;
}

/**
 * Virtualized transaction list. Owns:
 *   - the scroll-parent attachment for `VirtualList`
 *   - skeleton block while the first month load is in flight
 *   - empty state when filters yield zero rows
 *   - day-group headers + the row renderer
 *
 * All filtering/sorting/grouping logic lives in `useTransactionFilters`;
 * this component only renders.
 */
export function TransactionList({
  loading,
  activeTx,
  hasTransactionsOutsideMonth = false,
  monthLabel,
  onGoPreviousMonth,
  filtered,
  groupedByDate,
  groupCounts,
  flatItems,
  collapsedKeys,
  daySummaries,
  monthSummaries,
  showBalance,
  toggleDay,
  selectMode,
  selectedIds,
  hiddenTxIdSet,
  excludedStatTxIdSet,
  cancelledTxIdSet,
  txCategories,
  merchantRules,
  txSplits,
  txNotes = {},
  accounts,
  customCategories,
  hasReceipt,
  onToggleSelect,
  onSwipeHideTx,
  onSwipeDeleteManual,
  onRepeatExpense,
  onOpenTransaction,
  trailing,
  header,
  footer,
  onRefresh,
  searchEmpty,
  onRefreshError,
  onConnectBank,
}: TransactionListProps) {
  const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
  const cloudPullPending = useCloudPullPending();
  // Колбеки рядка стабільні між рендерами: `TxListItem` — `memo`, а
  // інлайн-замикання `() => f(t)` робили кожен рядок «новим» на кожен рендер.
  // Рядок сам передає свою операцію (`tx`) у колбек.
  const handleOpenDetails = useCallback(
    (tx: TxRowTx) => onOpenTransaction(tx as Transaction),
    [onOpenTransaction],
  );
  const handleSwipeDeleteManual = useCallback(
    (tx: TxRowTx) => onSwipeDeleteManual(tx as Transaction),
    [onSwipeDeleteManual],
  );
  // Read onboarding goals once per render — stable across the session.

  // Build a flat render list of alternating headers + item rows.
  // groupCounts[i] is 0 when the day is collapsed (set by the parent), so
  // collapsed days contribute only their header row.
  const renderRows = useMemo<RenderRow[]>(() => {
    const rows: RenderRow[] = [];
    let flatIdx = 0;
    let lastMonth = "";
    groupedByDate.forEach((group, gi) => {
      const count = groupCounts[gi] ?? 0;
      if (monthSummaries) {
        const monthKey = group.key.slice(0, 7);
        if (monthKey !== lastMonth) {
          rows.push({ kind: "month", monthKey });
          lastMonth = monthKey;
        }
      }
      // A collapsed day contributes only its header (count 0) → the header
      // becomes a self-contained rounded card (#13 Hybrid 1).
      rows.push({
        kind: "header",
        groupIndex: gi,
        key: group.key,
        standalone: count === 0,
      });
      for (let k = 0; k < count; k++) {
        const tx = flatItems[flatIdx];
        if (tx)
          rows.push({
            kind: "item",
            flatIndex: flatIdx,
            tx,
            firstInGroup: k === 0,
            lastInGroup: k === count - 1,
          });
        flatIdx++;
      }
    });
    return rows;
  }, [groupedByDate, groupCounts, flatItems, monthSummaries]);

  // Запас під кутову «Додати» дає лише нижній відступ контенту
  // (`page-tabbar-pad` нижче, разом зі смугою кнопки `--sgt-fab-inset`):
  // у кінці прокрутки останній рядок стоїть над кнопкою, а короткий список
  // до неї не дістає. Правий відступ двох останніх рядків (v3.2, п. 01)
  // знято 2026-11-18: він стискав рядки й угорі екрана, далеко від кнопки
  // (короткий список під пошуком: «неділя, 1 ли…», сума посеред рядка).

  // DataState contract:
  //   - `data === undefined` triggers the skeleton slot. We mark the
  //     query as still-loading only on the very first paint, when the
  //     parent month list is empty (`activeTx.length === 0`); subsequent
  //     background refetches keep `data` defined so the existing list
  //     stays visible while a stale-revalidate happens.
  //   - `isEmpty` reads the post-filter list (`filtered`) so the empty
  //     slot shows when filters/exclusions hide every row, not when the
  //     month payload itself is empty (which the skeleton already covers
  //     during the first paint).
  const txQuery: DataStateQueryLike<readonly Transaction[]> = {
    data: loading && activeTx.length === 0 ? undefined : filtered,
    isLoading: loading,
  };

  const skeleton = (
    // Skeleton — shape-aware: картка дня, як у справжньому списку
    // (заголовок «Сьогодні · N» із сумою, далі рядки через роздільник).
    <div
      className="overflow-hidden rounded-panel divide-y divide-line motion-safe:animate-pulse"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-3 bg-finyk/10 px-4 py-3">
        <SkeletonText pulse={false} className="w-24 h-3.5" />
        <SkeletonText pulse={false} className="w-16 h-3.5" />
      </div>
      {Array.from({ length: 8 }, (_, i) => (
        <SkeletonTransactionRow key={i} module="finyk" pulse={false} />
      ))}
    </div>
  );

  // Three empty surfaces share the same DataState slot:
  //   • no-data-at-all (`activeTx` empty AND nothing in any other month) →
  //     a list-scoped state, NOT the Overview tier-1 hero. Founder-UX audit
  //     round 2 (F1) flagged that Overview and Transactions rendered the
  //     exact same `ModuleEmptyState module="finyk"` hero back to back when
  //     a brand-new user tapped both tabs — same title, same illustration,
  //     same "Куди йдуть твої гроші?" pitch twice in a row. Overview answers
  //     "what does finyk do" (goal-aware hero, kept there); Transactions
  //     answers "why is this list empty" — short, list-appropriate copy, no
  //     inline action (the global "+ Додати витрату" FAB on `FinykApp` is
  //     the primary CTA; duplicating it here is the anti-pattern called out
  //     in `docs/design/design/empty-states.md`).
  //   • month-empty (`activeTx` empty but the user HAS transactions in other
  //     months) → month-scoped state. The first-run hero here read as data
  //     loss: on 1 серпня, with Monobank connected and a full July history,
  //     the tab greeted the user with «Куди йдуть твої гроші? Додай першу
  //     витрату… Підключи Monobank» (founder report 2026-07-31).
  //   • filter-empty (`activeTx` has rows but the user's filter zeroed
  //     `filtered`) → keep the descriptive "Немає транзакцій" state and
  //     just tint the leading icon container with the finyk accent so
  //     the surface still feels owned by the module.
  const emptyFallback =
    activeTx.length === 0 && hasTransactionsOutsideMonth ? (
      <div className="rounded-panel border border-dashed border-line bg-panel">
        <EmptyState
          title="Цей місяць ще порожній"
          description={
            // `monthLabel` is nominative ("серпень 2026 р.") — keep it after
            // "За", where Ukrainian accusative matches the nominative form for
            // masculine inanimate nouns, so no declension juggling is needed.
            monthLabel
              ? `За ${monthLabel} операцій немає. Гортай назад або додай запис вручну.`
              : "За цей місяць операцій немає. Гортай назад або додай запис вручну."
          }
          action={
            onGoPreviousMonth ? (
              <Button variant="outline" onClick={onGoPreviousMonth}>
                Попередній місяць
              </Button>
            ) : undefined
          }
        />
      </div>
    ) : activeTx.length === 0 ? (
      <div className="rounded-panel bg-panel px-5">
        <ModuleEmptyState
          module="finyk"
          variant="compact"
          title={messages.finykRedesign.transactionsEmptyTitle}
          description={messages.finykRedesign.transactionsEmptyDescription}
          {...(onConnectBank
            ? {
                onAction: onConnectBank,
                actionLabel: messages.finykRedesign.connectMonobank,
              }
            : {})}
        />
      </div>
    ) : searchEmpty ? (
      searchEmpty
    ) : (
      <div className="rounded-panel border border-dashed border-line bg-panel">
        <EmptyState
          title="Немає операцій"
          description="Зміни місяць чи фільтр або покажи приховані."
        />
      </div>
    );

  const content = (
    <div className="relative max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad">
      {!selectMode && <FinykContentEnd />}
      <h1 className="text-style-headline text-text mb-4">
        {messages.finykRedesign.transactionsTitle}
      </h1>
      {header}
      <DataState
        query={txQuery}
        skeleton={skeleton}
        empty={emptyFallback}
        isEmpty={(data) => data.length === 0}
      >
        {() => (
          <div className="-mx-px">
            <VirtualList
              items={renderRows}
              estimateSize={(index) => {
                const row = renderRows[index];
                if (!row) return ROW_HEIGHT_PX;
                if (row.kind === "month") return MONTH_HEADER_HEIGHT_PX;
                // Group-end rows carry the transparent day-gap (`pb`), so
                // seed the estimate a touch taller to reduce first-paint jump.
                if (row.kind === "header")
                  return HEADER_HEIGHT_PX + (row.standalone ? 10 : 0);
                return ROW_HEIGHT_PX + (row.lastInGroup ? 10 : 0);
              }}
              sizeKind={(index) => {
                const row = renderRows[index];
                if (row?.kind === "header")
                  return row.standalone ? "day-collapsed" : "day-open";
                if (row?.kind === "item")
                  return row.lastInGroup ? "item-last" : "item";
                return "month";
              }}
              scrollElement={scrollParent}
              overscan={8}
              getItemKey={(_, row) =>
                row.kind === "month"
                  ? `m-${row.monthKey}`
                  : row.kind === "header"
                    ? `h-${row.key}`
                    : `i-${row.tx.id}`
              }
            >
              {(row) => {
                if (row.kind === "month") {
                  return (
                    <TransactionMonthHeader
                      monthKey={row.monthKey}
                      summary={
                        monthSummaries?.[row.monthKey] ?? {
                          total: 0,
                          count: 0,
                          statCount: 0,
                        }
                      }
                      masked={!showBalance}
                    />
                  );
                }
                if (row.kind === "header") {
                  const group = groupedByDate[row.groupIndex];
                  if (!group) return <ListPlaceholder />;
                  const key = group.key;
                  const collapsed = collapsedKeys.has(key);
                  const summary = daySummaries[key] ?? {
                    total: 0,
                    count: 0,
                    statCount: 0,
                  };
                  // Коли у день є тільки «не в статистиці» транзакції, сховати
                  // суму — інакше побачимо «0,00₴» або (як раніше) злиплі
                  // перекази у вигляді доходу.
                  // #9 — показуємо суму завжди, коли вона є, але за вимкненого
                  // «ока» (showBalance=false) віддаємо її розмитою, а не ховаємо.
                  const hasTotal = summary.statCount > 0;
                  return (
                    <DayCardShell
                      today={key === getKyivDayKey()}
                      stackPosition={row.standalone ? "single" : "top"}
                    >
                      <TransactionDayHeader
                        dayKey={key}
                        collapsed={collapsed}
                        summary={summary}
                        showTotal={hasTotal}
                        masked={!showBalance}
                        onToggle={toggleDay}
                      />
                    </DayCardShell>
                  );
                }
                // row.kind === "item"
                const t = row.tx;
                if (!t) return <ListPlaceholder />;
                const rowTx = t as TxRowTx;
                return (
                  <DayCardShell
                    today={
                      getKyivDayKey(txEpochMs(row.tx) ?? 0) === getKyivDayKey()
                    }
                    stackPosition={row.lastInGroup ? "bottom" : "middle"}
                    inset={!row.firstInGroup}
                  >
                    <TxListItem
                      tx={rowTx}
                      rowIndex={row.flatIndex}
                      selectMode={selectMode}
                      selected={selectMode && selectedIds.has(t.id)}
                      hidden={hiddenTxIdSet.has(t.id)}
                      isExcludedFromStats={excludedStatTxIdSet.has(t.id)}
                      isCancelled={cancelledTxIdSet?.has(t.id) ?? false}
                      overrideCatId={txCategories[t.id]}
                      merchantRules={merchantRules}
                      txSplits={txSplits}
                      note={txNotes[t.id]}
                      accounts={accounts ?? NO_ACCOUNTS}
                      hideAmount={!showBalance}
                      customCategories={customCategories}
                      hasReceipt={hasReceipt?.(t.id) ?? false}
                      onToggleSelect={onToggleSelect}
                      onSwipeHideTx={onSwipeHideTx}
                      onSwipeDeleteManual={handleSwipeDeleteManual}
                      onOpenDetails={handleOpenDetails}
                      onRepeatExpense={onRepeatExpense}
                    />
                  </DayCardShell>
                );
              }}
            </VirtualList>
          </div>
        )}
      </DataState>

      {trailing}
    </div>
  );

  return (
    <>
      {onRefresh ? (
        <PullToRefresh
          onRefresh={onRefresh}
          onError={onRefreshError}
          variant="finyk"
          enabled={!cloudPullPending}
          onScrollElement={setScrollParent}
        >
          {content}
        </PullToRefresh>
      ) : (
        <div ref={setScrollParent} className="flex-1 overflow-y-auto">
          {content}
        </div>
      )}
      {footer}
    </>
  );
}
