import { useMemo } from "react";
import { buildFinykExcludedTxIds } from "@sergeant/finyk-domain";
import { assetTransferTxIds } from "@sergeant/finyk-domain/domain/assets";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import { findCancelledTxIds } from "@sergeant/finyk-domain/domain/refundMatching";
import { writeJSON } from "../lib/finykStorage";
import { toKyivISODate } from "@sergeant/shared";
import { useFinykStorageSlots } from "./useFinykStorageSlots";
import { useFinykStorageMutations } from "./useFinykStorageMutations";
import { useFinykMerchantRules } from "./useFinykMerchantRules";
import { useFinykTxTags } from "./useFinykTxTags";
import { useFinykDualWriteBoot } from "./useFinykDualWriteBoot";
import { useFinykDualWriteSync } from "./useFinykDualWriteSync";
import { useFinykSqliteReadBoot } from "./useFinykSqliteReadBoot";
import { useFinykMonoMirrorBoot } from "./useFinykMonoMirrorBoot";
import { useFinykMirrorTransactions } from "./useFinykStatTransactions";
import { useFinykCashOnHand } from "./useFinykCashOnHand";

// Public type re-exports — стабільний import path для зовнішніх consumer-ів
// (`AssetsForm.tsx`, `Overview.tsx`, тощо). Декомпозиція внутрішнього коду
// initiative-0001 не повинна ламати модулі поза `hooks/`.
export type {
  Subscription,
  ManualAsset,
  Budget,
  CustomCategory,
  ManualExpense,
  MonthlyPlan,
  NetworthEntry,
  RecurringCandidate,
} from "./useStorage.types";

/**
 * Finyk-storage hook — composition root.
 *
 * Внутрішньо складається з трьох незалежних шарів:
 *   - `useFinykStorageSlots`  — реєструє всі persisted slot-и (`usePersist`)
 *     і повертає bundle із значеннями + setter-ами.
 *   - `useFinykStorageMutations` — мутаційні методи (toggle/add/remove/
 *     update). Чисті по відношенню до React state — лише setters з slots.
 *   - `useFinykBackupSync` — більше не підключений (експорт/імпорт прибрано як мертвий код); лишився `applyData` із тестом.
 *
 * Публічний контракт повертає обʼєкт із плоскою формою — як до
 * декомпозиції — щоб `FinykApp.tsx` і `core/settings/FinykSection.tsx`
 * не змінювалися (initiative 0001 — module decomposition).
 */
export function useStorage(
  // `toast` лишився в сигнатурі для сумісності з викликачем (`FinykApp`):
  // імпорт файлу, якому він слугував, прибрано разом із `importData`.
  _options: {
    toast?: {
      success: (msg: string) => number;
      error: (msg: string) => number;
    };
  } = {},
) {
  const slots = useFinykStorageSlots();
  const mutations = useFinykStorageMutations(slots);
  const merchantRulesApi = useFinykMerchantRules(slots);
  const txTagsApi = useFinykTxTags(slots);

  // Mirror every slot mutation into SQLite (best-effort). `FinykBootGate`
  // in `RootLayout` installs the same context app-wide so the hub AI
  // assistant can mirror chat-action writes even when the Finyk screen
  // isn't mounted — але той гейт історично вимагав сесію, тож для
  // анонімного відвідувача він рендерив нічого і `useFinykDualWriteSync`
  // stays a permanent no-op (`triggerFinykDualWrite` short-circuits on
  // an unregistered context). Booting here too is what Fizruk
  // (`FizrukApp`) and Nutrition (`NutritionApp`) already do (Routine
  // registers only via `RoutineBootCluster`, see `useRoutineAppState`);
  // without it every expense an anonymous visitor adds lives in the warm
  // cache only and dies on reload — measured 2026-08-06, see
  // `docs/work/specs/anonymous-local-first-persistence.md`.
  // Re-registration is safe: the registry is a stack (`liveContexts` in
  // `lib/sqliteWriter/index.ts`, PR-R1), both call sites build an
  // equivalent context and each teardown removes only its own.
  useFinykDualWriteBoot();
  useFinykDualWriteSync(slots);

  // Stage 4 PR #037 — boot the SQLite read overlay (idempotent, only
  // when `feature.finyk.sqlite_v2.read_sqlite` is on). The overlay
  // itself lives inside `useFinykStorageSlots` above so the slot
  // values returned to consumers reflect the SQLite cache once it
  // warms; LS reads stay as a synchronous first-paint fallback.
  useFinykSqliteReadBoot();
  // PR #038 — boot the Mono cache mirror so `useMonobankWebhook` can
  // overlay reads from the local `finyk_mono_*` tables before the
  // first network fetch lands.
  useFinykMonoMirrorBoot();

  const {
    hiddenAccounts,
    setHiddenAccounts,
    budgets,
    setBudgets,
    subscriptions,
    setSubscriptions,
    manualAssets,
    setManualAssets,
    manualDebts,
    setManualDebts,
    receivables,
    setReceivables,
    hiddenTxIds,
    monthlyPlan,
    setMonthlyPlan,
    txCategories,
    txNotes,
    txSplits,
    monoDebtLinkedTxIds,
    networthHistory,
    setNetworthHistory,
    customCategories,
    excludedStatTxIds,
    manualExpenses,
    setManualExpenses,
    dismissedRecurring,
    showBalance,
    setShowBalance,
    networthSnapshotRef,
  } = slots;

  // ID транзакцій привʼязаних до пасивів — для відстеження погашення в Assets.
  // НЕ виключаємо зі статистики: привʼязка до боргу не змінює категорію
  // транзакції — вона лишається в тій категорії, яку має (MCC/ключові
  // слова/override), а "Борги та кредити" тут — це лише категорія-кандидат
  // для MCC 6012/6051/6099 і для описів із борговими ключовими словами, не
  // гарантований результат привʼязки (знахідка 2026-09-11, звіт власника
  // про непорахований борг). MCC 4829 у цьому переліку стояв один день і
  // 2026-09-12 знятий — він означає «переказ», а не «борг».
  const debtLinkedTxIds = useMemo(
    () =>
      new Set<string>([
        ...manualDebts.flatMap((d) => d.linkedTxIds || []),
        ...Object.values(monoDebtLinkedTxIds).flat(),
      ]),
    [manualDebts, monoDebtLinkedTxIds],
  );

  // Зі статистики виключаємо: приховані, внутрішні перекази, дебіторку (щоб
  // повернення боргу не рахувалось як дохід) та явно виключені.
  //
  // AI-CONTEXT: `transactions` тут — ручні/імпортовані записи, бо тільки вони
  // несуть мітку переказу в самому записі (`category: "internal_transfer"`);
  // банківські транзакції позначаються через мапу `txCategories`. Без цього
  // аргументу ручний переказ рахувався витратою скрізь, крім дайджесту й коуча.
  //
  // Обидві множини мемоїзовані не для економії самого підрахунку: вони йдуть
  // у залежності десятка `useMemo` Огляду й аналітики. Нова ідентичність на
  // кожному рендері перераховувала всю статистику по всіх записах щоразу,
  // коли будь-що перемальовувало Фінік.
  const manualTxs = useMemo(
    () => manualExpenses.map(manualExpenseToTransaction),
    [manualExpenses],
  );
  const excludedBase = useMemo(
    () =>
      buildFinykExcludedTxIds({
        hiddenTxIds,
        txCategories,
        receivables,
        excludedStatTxIds,
        transactions: manualTxs,
        // Внески й повернення рахунків-активів (спека finyk-savings-assets).
        assetTransferTxIds: assetTransferTxIds(manualAssets),
      }),
    [
      hiddenTxIds,
      txCategories,
      receivables,
      excludedStatTxIds,
      manualTxs,
      manualAssets,
    ],
  );

  // Банківські операції мусять пройти ті самі правила рівня транзакції, що
  // й ручні: скасовані пари («Uklon −189» + «Скасування. Uklon +189»,
  // рішення власника 2026-10-01), переказ, позначений на самій операції, і
  // операція валютної картки без курсу НБУ (центи не стають гривнями,
  // Журнал рішень 2026-11-25). Банк беремо з SQLite-дзеркала, а не з `mono`:
  // цей хук від банку не залежить, а пара потребує обох ніг.
  //
  // AI-CONTEXT: доки сюди йшли лише скасовані пари, Огляд рахував витратою
  // доларову покупку без курсу (центи як копійки), а хаб і решта споживачів
  // `buildFinykExcludedTxIds` її виключали, і витрати дня в Огляді й на хабі
  // розходились (фідбек власника 2026-12-14). Правила готівки тут не застосовуються
  // (`cashOnHand` не передано), вони йдуть окремо нижче.
  //
  // AI-CONTEXT: у залежності йде ключ-рядок, а не сам Set. Дзеркало
  // оновлюється після кожного мережевого запиту, і нова ідентичність
  // `excludedTxIds` на кожне оновлення перераховувала б усю статистику
  // Огляду, хоча набір виключених банківських операцій майже не змінюється.
  const bankTxs = useFinykMirrorTransactions();
  const txLevelKey = useMemo(
    () =>
      JSON.stringify(
        [
          ...buildFinykExcludedTxIds({
            transactions: [...manualTxs, ...bankTxs],
          }),
        ].sort(),
      ),
    [manualTxs, bankTxs],
  );
  const txLevelExcludedIds = useMemo(
    () => new Set<string>(JSON.parse(txLevelKey) as string[]),
    [txLevelKey],
  );
  // Скасовані пари окремо: Операції підписують ними рядки «Скасовано».
  // Вони вже є в `txLevelExcludedIds`, тож у статистику це нічого не додає.
  const cancelledKey = useMemo(
    () =>
      JSON.stringify(
        [...findCancelledTxIds([...manualTxs, ...bankTxs])].sort(),
      ),
    [manualTxs, bankTxs],
  );
  const cancelledTxIds = useMemo(
    () => new Set<string>(JSON.parse(cancelledKey) as string[]),
    [cancelledKey],
  );
  // «Готівка на руках» (ADR-0076): банківські зняття після створення
  // рахунку стали переказом на готівку і теж виходять зі статистики. Те саме
  // правило `buildFinykExcludedTxIds` застосовує поза модулем.
  const cash = useFinykCashOnHand(slots, bankTxs);
  const { cashTransferTxIds, cashFlowExcludedTxIds } = cash;
  const excludedTxIds = useMemo(() => {
    if (
      txLevelExcludedIds.size === 0 &&
      cashTransferTxIds.size === 0 &&
      cashFlowExcludedTxIds.size === 0
    ) {
      return excludedBase;
    }
    const merged = new Set(excludedBase);
    for (const id of txLevelExcludedIds) merged.add(id);
    for (const id of cashTransferTxIds) merged.add(id);
    for (const id of cashFlowExcludedTxIds) merged.add(id);
    return merged;
  }, [
    excludedBase,
    txLevelExcludedIds,
    cashTransferTxIds,
    cashFlowExcludedTxIds,
  ]);

  const saveNetworthSnapshot = (networth: number) => {
    const today = toKyivISODate();
    const rounded = Math.round(networth);
    const snap = networthSnapshotRef.current;
    if (snap.date === today && snap.value !== null) {
      if (snap.value === rounded) return;
      const changePct =
        snap.value !== 0 ? Math.abs((rounded - snap.value) / snap.value) : 1;
      if (changePct < 0.01) return;
    }
    networthSnapshotRef.current = { date: today, value: rounded };
    writeJSON("finyk_networth_last_snap", { date: today, value: rounded });
    // §1.9: `today` above is already the Kyiv day key ("YYYY-MM-DD") — slice
    // it instead of re-deriving the month from the host clock, which drifted
    // a month at the Kyiv midnight boundary on non-Kyiv devices.
    const key = today.slice(0, 7);
    setNetworthHistory((prev) => {
      const filtered = prev.filter((s) => s.month !== key);
      return [...filtered, { month: key, networth: rounded }]
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-12);
    });
  };

  return {
    storageReady: slots.storageReady,
    hiddenAccounts,
    setHiddenAccounts,
    toggleHideAccount: mutations.toggleHideAccount,
    budgets,
    setBudgets,
    subscriptions,
    setSubscriptions,
    updateSubscription: mutations.updateSubscription,
    addSubscriptionFromRecurring: mutations.addSubscriptionFromRecurring,
    dismissedRecurring,
    dismissRecurring: mutations.dismissRecurring,
    restoreDismissedRecurring: mutations.restoreDismissedRecurring,
    manualAssets,
    setManualAssets,
    manualDebts,
    setManualDebts,
    receivables,
    setReceivables,
    monthlyPlan,
    setMonthlyPlan,
    setLinkedTxRole: mutations.setLinkedTxRole,
    dismissDebtPaymentSuggestion: mutations.dismissDebtPaymentSuggestion,
    hiddenTxIds,
    hideTx: mutations.hideTx,
    excludedTxIds,
    cancelledTxIds,
    cashOnHand: cash.cashOnHand,
    cashBalanceMinor: cash.cashBalanceMinor,
    cashTransferTxIds,
    cashFlowOptions: cash.cashFlowOptions,
    cashDepositTxIds: cash.cashDepositTxIds,
    toggleCashIgnoreDeposit: cash.toggleCashIgnoreDeposit,
    setCashFlowOption: cash.setCashFlowOption,
    createCashOnHand: cash.createCashOnHand,
    setCashActualAmount: cash.setCashActualAmount,
    toggleCashCountAsExpense: cash.toggleCashCountAsExpense,
    rememberManualAccount: cash.rememberManualAccount,
    debtTxIds: debtLinkedTxIds, // зворотна сумісність
    txCategories,
    customCategories,
    addCustomCategory: mutations.addCustomCategory,
    editCustomCategory: mutations.editCustomCategory,
    removeCustomCategory: mutations.removeCustomCategory,
    restoreCustomCategory: mutations.restoreCustomCategory,
    overrideCategory: mutations.overrideCategory,
    // Правила «Завжди так для цього магазину» (2026-10-01). Резолвер бере
    // `merchantRuleIndex`; агрегатори — `withMerchantRuleOverrides`.
    merchantRules: merchantRulesApi.merchantRules,
    merchantRuleIndex: merchantRulesApi.merchantRuleIndex,
    upsertMerchantRule: merchantRulesApi.upsertMerchantRule,
    undoMerchantRule: merchantRulesApi.undoMerchantRule,
    deleteMerchantRule: merchantRulesApi.deleteMerchantRule,
    restoreMerchantRules: merchantRulesApi.restoreMerchantRules,
    txNotes,
    setTxNote: mutations.setTxNote,
    // Теги операцій (Р6 спеки finyk-analytics-v3): синк через finyk_tx_tags.
    ...txTagsApi,
    txSplits,
    setSplitTx: mutations.setSplitTx,
    monoDebtLinkedTxIds,
    toggleMonoDebtTx: mutations.toggleMonoDebtTx,
    debtLinkedTxIds,
    networthHistory,
    saveNetworthSnapshot,
    excludedStatTxIds,
    toggleExcludeFromStats: mutations.toggleExcludeFromStats,
    manualExpenses,
    setManualExpenses,
    addManualExpense: mutations.addManualExpense,
    restoreManualExpense: mutations.restoreManualExpense,
    editManualExpense: mutations.editManualExpense,
    removeManualExpense: mutations.removeManualExpense,
    showBalance,
    setShowBalance,
  };
}
