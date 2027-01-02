import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { KYIV_TIME_ZONE, formatDayMonth } from "@shared/lib/time/formatDate";
import { Money } from "@shared/components/ui/Money";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { withManualExpenses } from "@sergeant/finyk-domain/domain/transactions";
import { buildBalanceForecast } from "@sergeant/finyk-domain/domain/balanceForecast";
import { filterVisibleAccounts } from "@sergeant/finyk-domain/lib/accounts";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { finykForecastMessages } from "@shared/i18n/uk.finykForecast";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { messages } from "@shared/i18n/uk";
import { RecurringSuggestions } from "../../components/RecurringSuggestions";
import { useBankHistoryTx } from "../../hooks/useBankHistoryTx";
import { useRecurringCandidates } from "../../hooks/useRecurringCandidates";
import { useRecurringHistory } from "../../hooks/useRecurringHistory";
import { latestFxRatesFromTransactions } from "../../lib/fxRates";
import { AssetsSubscriptionsSection } from "../AssetsSubscriptionsSection";
import { SubscriptionForm } from "../SubscriptionForm";
import { AssetsTxPickerView } from "../AssetsTxPickerView";
import { useAssetsState, type AssetsProps } from "../useAssetsState";
import { useFlowSchedule } from "../overview/useFlowSchedule";
import { BalanceForecastRow } from "./BalanceForecast";
import { PlannedFlowsCard } from "./PlannedFlowsCard";
import { UpcomingSubscriptionSheet } from "./UpcomingSubscriptionSheet";
import { useUpcomingSubscriptionSheet } from "./useUpcomingSubscriptionSheet";

/**
 * Блок «майбутнього» на сторінці Планування: найближчі платежі, підказки
 * про регулярні витрати («схоже на підписку»), список підписок і вхід у
 * форму нової підписки.
 *
 * AI-CONTEXT: до 2026-09-03 підписки й підказки жили в «Активах», а
 * «Найближчі платежі» — в Огляді (канон § 13, рядок «Дублювання
 * підписок»). Рішення власника 2026-09-03: «Активи» — це баланс (картки,
 * банки, борги, мені винні), а все, що про майбутнє — план, підписки,
 * регулярні потоки, ліміти, цілі — живе в Плануванні. Стан беремо з
 * `useAssetsState`: він уже вміє форму підписки, прив'язку транзакцій і
 * місячну суму, і дублювати цю логіку заради іншої сторінки не варто.
 * Зайві для цієї сторінки поля хука (активи/пасиви) просто не читаються.
 */
const t = messages.finyk.planning;
const p = finykPagesMessages.plan;
const f = finykForecastMessages;

export function PlanningSubscriptions({
  mono,
  storage,
  showBalance = true,
  initialOpen = false,
  initialOpenRecurring = false,
  openSubscriptionSignal,
}: {
  mono: AssetsProps["mono"];
  storage: AssetsProps["storage"] &
    Partial<
      Pick<
        ReturnType<typeof import("../../hooks/useStorage").useStorage>,
        "txCategories" | "overrideCategory"
      >
    >;
  showBalance?: boolean;
  /** `?section=subscriptions` — розгорнути список одразу. */
  initialOpen?: boolean;
  /**
   * `?section=recurring` — розгорнути блок «Можливі підписки». Саме сюди
   * веде хаб-інсайт «Знайшов повторення»: він тільки вказує, а деталі
   * кандидата (сума, періодичність, впевненість) і кнопка «+ Підписка»
   * живуть тут. Згорнутий блок робив би тап по інсайту беззмістовним.
   */
  initialOpenRecurring?: boolean;
  /**
   * Founder-UX audit round 2 (F2): триггер відкриття форми підписки з
   * комбінованого пікера «Запланувати», який тепер живе в `Budgets.tsx` —
   * фізично іншому React-піддереві з власним `useAssetsState`-інстансом, а
   * не тим, який тримає ЦЕЙ компонент. Пряме посилання на
   * `openSubscriptionForm` іншого інстансу неможливе, тож `FinykApp`
   * інкрементує лічильник при виборі пункту «Підписка» — кожна зміна
   * значення (не саме монтування) відкриває форму тут.
   */
  openSubscriptionSignal?: number;
}) {
  const state = useAssetsState({
    mono,
    storage,
    showBalance,
    initialOpenSubscriptions: initialOpen || initialOpenRecurring,
  });
  const {
    open,
    setOpen,
    subscriptions,
    transactions,
    dismissedRecurring,
    excludedTxIds,
    addSubscriptionFromRecurring,
    dismissRecurring,
    openSubscriptionForm,
    manualDebts,
    receivables,
  } = state;

  // Підказки «схоже на підписку» читають дзеркало з фіксованим вікном, а не
  // `transactions` (див. `useRecurringHistory`: воно міняло зміст разом зі
  // станом завантаження, і кандидати зʼявлялись хвилями). Ручні витрати
  // домішуються так само, як в Огляді (`useOverviewData`), інакше
  // регулярна готівкова чи імпортована витрата зникала б з «Можливих
  // підписок», а інсайт Огляду на неї вказував би далі.
  const recurringBank = useRecurringHistory(mono.fetchRange);
  const recurringTx = useMemo(
    () => withManualExpenses(recurringBank, storage.manualExpenses),
    [recurringBank, storage.manualExpenses],
  );

  // Курси валютних підписок беруться з тієї ж історії (мережа + дзеркало), що
  // й у «Можна сьогодні» (Огляд, Планування): без цього та сама підписка
  // давала різну суму в гривні на двох екранах.
  const historyTx = useBankHistoryTx(mono.transactions);
  // Розклад теж читає історію, а не місячний `transactions`: інакше першого
  // числа списання з кінця минулого місяця не видно, і вже сплачений платіж
  // показувався б як майбутній.
  const scheduleTx = useMemo(
    () => withManualExpenses(historyTx, storage.manualExpenses),
    [historyTx, storage.manualExpenses],
  );
  const fxRates = useMemo(
    () => latestFxRatesFromTransactions(scheduleTx),
    [scheduleTx],
  );

  const prevSubscriptionSignal = useRef(openSubscriptionSignal);
  useEffect(() => {
    if (
      openSubscriptionSignal !== undefined &&
      openSubscriptionSignal !== prevSubscriptionSignal.current
    ) {
      openSubscriptionForm();
    }
    prevSubscriptionSignal.current = openSubscriptionSignal;
    // `openSubscriptionForm` не мемоізований (нова ідентичність щорендеру), але
    // повторний запуск безпечний: `prevSubscriptionSignal` уже дорівнює сигналу.
  }, [openSubscriptionSignal, openSubscriptionForm]);

  const nowMs = useKyivDayNow();
  const kyivToday = getKyivDateParts(nowMs);
  const { plannedFlows, subscriptionFlows } = useFlowSchedule({
    subscriptions,
    manualDebts,
    receivables,
    transactions: scheduleTx,
    kyivYear: kyivToday.year,
    kyivMonth: kyivToday.month - 1,
    kyivDay: kyivToday.day,
  });

  // Без карток і готівки рахувати нема від чого.
  const { cashBalanceMinor, monoTotal } = state;
  const hasBalance =
    cashBalanceMinor != null ||
    filterVisibleAccounts(
      state.accounts as Parameters<typeof filterVisibleAccounts>[0],
      state.hiddenAccounts,
    ).length > 0;
  const forecast = useMemo(
    () =>
      hasBalance
        ? buildBalanceForecast({
            subscriptions,
            manualDebts,
            receivables,
            transactions: scheduleTx,
            nowMs,
            fxRates,
            balanceMinor: Math.round(monoTotal * 100) + (cashBalanceMinor ?? 0),
          })
        : null,
    [
      hasBalance,
      subscriptions,
      manualDebts,
      receivables,
      scheduleTx,
      nowMs,
      fxRates,
      monoTotal,
      cashBalanceMinor,
    ],
  );

  const recurring = useRecurringCandidates({
    transactions: recurringTx,
    subscriptions,
    dismissedRecurring,
    excludedTxIds,
  });

  // Найближче списання чи борг: одне, з повним списком за тапом.
  const next = [...plannedFlows, ...subscriptionFlows]
    .filter((x) => x.daysLeft >= 0 && Number.isFinite(x.dueDate.getTime()))
    .sort((x, y) => x.daysLeft - y.daysLeft)[0];
  const [editRequest, setEditRequest] = useState<{
    subId: string;
    n: number;
  } | null>(null);
  // Монотонний номер запиту: після скидання в `null` новий запит не має
  // збігтися з уже баченим карткою.
  const editRequestSeq = useRef(0);
  const clearEditRequest = useCallback(() => setEditRequest(null), []);
  const upcoming = useUpcomingSubscriptionSheet({
    plannedFlows,
    subscriptions,
    transactions,
    nowMs,
    updateSubscription: state.updateSubscription,
    setSubscriptions: state.setSubscriptions,
    txCategories: storage.txCategories,
    overrideCategory: storage.overrideCategory,
    onRequestEdit: (subId) => {
      setOpen((v) => ({ ...v, subscriptions: true }));
      editRequestSeq.current += 1;
      setEditRequest({ subId, n: editRequestSeq.current });
    },
  });

  if (state.txPicker) {
    return (
      <AssetsTxPickerView
        txPicker={state.txPicker}
        setTxPicker={state.setTxPicker}
        accounts={state.accounts as never}
        transactions={state.transactions}
        loading={state.loadingTx}
        error={state.transactionsError}
        onRetry={state.refetchTransactions}
        monoDebtLinkedTxIds={state.monoDebtLinkedTxIds}
        toggleMonoDebtTx={state.toggleMonoDebtTx}
        subscriptions={state.subscriptions}
        updateSubscription={state.updateSubscription}
        manualDebts={state.manualDebts}
        receivables={state.receivables}
        setLinkedTxRole={state.setLinkedTxRole}
        showBalance={state.showBalance}
        customCategories={state.customCategories}
      />
    );
  }

  const count = subscriptions.length;
  const possible = recurring.filter((c) => !c.weakEvidence).length;
  const nextDate =
    next && formatDayMonth(next.dueDate, { timeZone: KYIV_TIME_ZONE });
  const nextAmount = next && next.amount != null && next.currency && (
    <span className="tabular-nums">
      {showBalance ? (
        <Money
          amount={next.amount}
          symbol={next.currency}
          maxFractionDigits={2}
          tone="inherit"
        />
      ) : (
        "••••"
      )}
    </span>
  );
  const possibleLabel =
    possible > 0
      ? pluralUa(possible, {
          one: p.possibleOne,
          few: p.possibleFew,
          many: p.possibleMany,
        }).replace("{n}", String(possible))
      : null;

  // Нічого не заплановано й нічого не знайдено: рядок сказав би лише «немає».
  const isEmpty = !next && count === 0 && recurring.length === 0;

  return (
    <div id="finyk-subscriptions-section">
      <UpcomingSubscriptionSheet
        {...upcoming.sheet}
        showBalance={showBalance}
      />
      {forecast &&
        (forecast.entries.length > 0 || forecast.skipped.length > 0) && (
          <>
            <SectionHeading
              as="h2"
              size="lg"
              className="pb-1"
              meta={f.until.replace("{date}", formatDayMonth(forecast.endDate))}
            >
              {f.section}
            </SectionHeading>
            <BalanceForecastRow
              forecast={forecast}
              showBalance={showBalance}
              onAddPayment={openSubscriptionForm}
            />
          </>
        )}
      {(!isEmpty || open.subscriptions) && (
        <button
          type="button"
          aria-expanded={open.subscriptions}
          onClick={() =>
            setOpen((v) => ({ ...v, subscriptions: !v.subscriptions }))
          }
          className="flex min-h-[60px] w-full items-center gap-3 border-t border-line py-1.5 text-left focus-ring"
        >
          {/* Із підписками рядок називає список. Сума стоїть у підписі
              біля найближчого платежу, щоб не читалась як загальна. */}
          <span className="min-w-0 flex-1">
            <span className="block text-style-body font-semibold text-text wrap-break-word">
              {count > 0
                ? p.allSubs.replace("{n}", String(count))
                : next
                  ? `${f.nearest} ${next.title}`
                  : t.subscriptionsTitle}
            </span>
            {next ? (
              <span className="block text-style-caption text-muted wrap-break-word">
                {count > 0 && `${f.nearest} ${next.title} · `}
                {nextDate}
                {nextAmount && <> · {nextAmount}</>}
              </span>
            ) : (
              count === 0 &&
              !possibleLabel && (
                <span className="block text-style-caption text-muted">
                  {p.noSubs}
                </span>
              )
            )}
            {possibleLabel && (
              <span className="block text-style-caption text-muted">
                {possibleLabel}
              </span>
            )}
          </span>
          <MorphChevron open={open.subscriptions} className="text-muted" />
        </button>
      )}
      {open.subscriptions && (
        <div className="space-y-4 pb-4">
          <PlannedFlowsCard
            plannedFlows={upcoming.flowsWithHints}
            showBalance={showBalance}
            onSelectSubscription={upcoming.open}
          />
          <AssetsSubscriptionsSection
            state={state}
            fxRates={fxRates}
            editRequest={editRequest}
            onEditRequestConsumed={clearEditRequest}
          />
          <RecurringSuggestions
            candidates={recurring}
            onAdd={(candidate) => addSubscriptionFromRecurring?.(candidate)}
            onDismiss={(key) => dismissRecurring?.(key)}
            defaultOpen={initialOpenRecurring}
          />
        </div>
      )}
      {state.showSubForm && (
        <SubscriptionForm
          newSub={state.newSub}
          setNewSub={state.setNewSub}
          setSubscriptions={state.setSubscriptions}
          setShowSubForm={state.setShowSubForm}
          transactions={transactions}
          showBalance={showBalance}
          onAdded={() => setOpen((v) => ({ ...v, subscriptions: true }))}
        />
      )}
    </div>
  );
}
