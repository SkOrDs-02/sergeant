import { KYIV_TIME_ZONE, formatDayMonth } from "@shared/lib/time/formatDate";
import { Money } from "@shared/components/ui/Money";
import { Card } from "@shared/components/ui/Card";
import { CardGroupExit, useInCardGroup } from "@shared/components/ui/CardGroup";
/**
 * Last validated: 2026-09-11
 * Status: Active
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { withManualExpenses } from "@sergeant/finyk-domain/domain/transactions";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { messages } from "@shared/i18n/uk";
import { RecurringSuggestions } from "../../components/RecurringSuggestions";
import { useBankHistoryTx } from "../../hooks/useBankHistoryTx";
import { useRecurringHistory } from "../../hooks/useRecurringHistory";
import { latestFxRatesFromTransactions } from "../../lib/fxRates";
import { SectionBar } from "../AssetsBars";
import { AssetsSubscriptionsSection } from "../AssetsSubscriptionsSection";
import { AssetsTxPickerView } from "../AssetsTxPickerView";
import { useAssetsState, type AssetsProps } from "../useAssetsState";
import { useFlowSchedule } from "../overview/useFlowSchedule";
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
  const inGroup = useInCardGroup();
  const state = useAssetsState({
    mono,
    storage,
    showBalance,
    initialOpenSubscriptions: initialOpen,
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
  const fxRates = useMemo(
    () =>
      latestFxRatesFromTransactions(
        withManualExpenses(historyTx, storage.manualExpenses),
      ),
    [historyTx, storage.manualExpenses],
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
    transactions,
    kyivYear: kyivToday.year,
    kyivMonth: kyivToday.month - 1,
    kyivDay: kyivToday.day,
  });

  const dueSubscriptions = subscriptionFlows
    .filter((s) => s.daysLeft >= 0 && Number.isFinite(s.dueDate.getTime()))
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const nextSub = dueSubscriptions[0];
  const week = dueSubscriptions.filter((s) => s.daysLeft < 7);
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
      <CardGroupExit>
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
      </CardGroupExit>
    );
  }

  return (
    <div
      className={inGroup ? undefined : "space-y-7"}
      id="finyk-subscriptions-section"
    >
      <PlannedFlowsCard
        plannedFlows={upcoming.flowsWithHints}
        showBalance={showBalance}
        onSelectSubscription={upcoming.open}
      />
      <CardGroupExit>
        <UpcomingSubscriptionSheet
          {...upcoming.sheet}
          showBalance={showBalance}
        />
      </CardGroupExit>

      <Card padding="none" className="overflow-hidden">
        <SectionBar
          title={t.subscriptionsTitle}
          iconName="refresh-cw"
          iconTone="finyk"
          summary={`${subscriptions.length} ${pluralUa(subscriptions.length, {
            one: t.activeOne,
            few: t.activeFew,
            many: t.activeMany,
          })}`}
          open={open.subscriptions}
          onToggle={() =>
            setOpen((v) => ({ ...v, subscriptions: !v.subscriptions }))
          }
        />
        {!open.subscriptions && nextSub && (
          <div className="px-4 pb-3 text-style-caption text-muted">
            {t.upcoming} ·{" "}
            {formatDayMonth(nextSub.dueDate, { timeZone: KYIV_TIME_ZONE })} ·{" "}
            {nextSub.title}{" "}
            {showBalance && nextSub.currency && nextSub.amount != null && (
              <Money
                amount={nextSub.amount}
                symbol={nextSub.currency}
                kopecks
              />
            )}
          </div>
        )}
        {open.subscriptions && (
          <div className="px-4 pt-4">
            {week.length > 1 && (
              <div className="mb-3 text-style-caption">
                <p className="font-medium text-text">{t.nextWeek}</p>
                {week.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex flex-wrap items-baseline gap-x-2 py-1"
                  >
                    <span className="text-muted">
                      {formatDayMonth(sub.dueDate, {
                        timeZone: KYIV_TIME_ZONE,
                      })}
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {sub.title}
                    </span>
                    {showBalance && sub.currency && sub.amount != null && (
                      <Money
                        amount={sub.amount}
                        symbol={sub.currency}
                        kopecks
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
            <AssetsSubscriptionsSection
              state={state}
              fxRates={fxRates}
              editRequest={editRequest}
              onEditRequestConsumed={clearEditRequest}
            />
          </div>
        )}
      </Card>
      <RecurringSuggestions
        transactions={recurringTx}
        subscriptions={subscriptions}
        dismissedRecurring={dismissedRecurring}
        excludedTxIds={excludedTxIds}
        onAdd={(candidate) => addSubscriptionFromRecurring?.(candidate)}
        onDismiss={(key) => dismissRecurring?.(key)}
        defaultOpen={initialOpenRecurring}
      />
    </div>
  );
}
