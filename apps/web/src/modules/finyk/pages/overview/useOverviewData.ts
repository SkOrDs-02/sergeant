import { getFinykDayPlan } from "../../lib/dayPlan";

/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, useEffect } from "react";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { ucFirst } from "@shared/lib/ui/ucFirst";
import { calcFinykSpendingTotal } from "../../utils";
import { useFlowSchedule } from "./useFlowSchedule";
import type { useStorage } from "../../hooks/useStorage";
import type { useUnifiedFinanceData } from "../../hooks/useUnifiedFinanceData";

import { getMonthlySummary } from "@sergeant/finyk-domain/domain/selectors";
import {
  calcLimitUsages,
  isBudgetAlert,
  getCurrentMonthContext,
} from "@sergeant/finyk-domain/domain/budget";
import { dailySpendSeries } from "@sergeant/finyk-domain/lib/dailySpendSeries";
import { withMerchantRuleOverrides } from "@sergeant/finyk-domain/lib/merchantRuleOverrides";
import { useMerchantModelDecisions } from "../../lib/merchantCategoryDecisions";
import {
  filterStatTransactions,
  withManualExpenses,
} from "@sergeant/finyk-domain/domain/transactions";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import { logger } from "@shared/lib";
import {
  computeAssetsSummary,
  countExcludedManualAssets,
} from "@sergeant/finyk-domain/domain/assets/aggregates";
import { computeMonthlySaved } from "@sergeant/finyk-domain/domain/assets/savings";
import { monoHoldingFxRates } from "@sergeant/finyk-domain/lib/accounts";
import { toDomainAsset } from "../../lib/manualAssetAdapter";
import { filterToKyivMonth, txEpochMs } from "../../lib/monthWindow";
import { useRecurringHistory } from "../../hooks/useRecurringHistory";
import { useRefundContext } from "../../hooks/useRefundContext";
import { useBankHistoryTx } from "../../hooks/useBankHistoryTx";
import { KYIV_TIME_ZONE, formatDayMonth } from "@shared/lib/time/formatDate";

type StorageLike = ReturnType<typeof useStorage>;
type MergedMonoLike = ReturnType<typeof useUnifiedFinanceData>["mergedMono"];

// Модульна константа, а не `= []` у деструктуризації: свіжий літерал на
// кожен рендер ламав би мемо капіталу.
const NO_FOREIGN_ACCOUNTS: MergedMonoLike["foreignAccounts"] = [];

// ── Pure helpers ────────────────────────────────────────────────────

// ── Hook ────────────────────────────────────────────────────────────

export interface UseOverviewDataParams {
  mono: MergedMonoLike;
  storage: StorageLike;
  onNavigate?: ((page: string) => void) | undefined;
}

export function useOverviewData({ mono, storage }: UseOverviewDataParams) {
  const {
    realTx,
    loadingTx,
    clientInfo,
    accounts,
    foreignAccounts = NO_FOREIGN_ACCOUNTS,
    transactions,
    syncState,
    lastUpdated,
    error: monoError,
    refresh: monoRefresh,
    privatTotal = 0,
    privatDebt = 0,
    jars,
  } = mono;
  const {
    budgets,
    subscriptions,
    manualDebts,
    receivables,
    hiddenAccounts,
    excludedTxIds,
    monthlyPlan,
    networthHistory,
    saveNetworthSnapshot,
    txCategories: explicitTxCategories,
    merchantRuleIndex,
    txSplits,
    manualAssets,
    customCategories,
    // `manualExpenses` is always a concrete array from the storage slots
    // (useFinykStorageSlots types it `ManualExpense[]`), so no default is
    // needed. A `= []` default would mint a fresh literal in component scope
    // that the React Compiler treats as a locally-created mutable value and
    // refuses to preserve as a memo dependency
    // (react-hooks/preserve-manual-memoization).
    manualExpenses,
    cashBalanceMinor,
  } = storage;

  // The current financial day is kept as a primitive epoch, refreshed at midnight, and
  // immediately routed through Kyiv helpers (getKyivDateParts below +
  // getCurrentMonthContext), so no host-local day boundary ever leaks out of
  // this hook. Using `Date.now()` (a number) instead of a `new Date()` object
  // keeps this instant a scalar the React Compiler can track — a component-scope
  // `Date` reads as a locally-created mutable value that poisons every derived
  // memo dependency (react-hooks/preserve-manual-memoization).
  const nowMs = useKyivDayNow();
  // Anchor every calendar-window computation below to Europe/Kyiv (the
  // domain time invariant) instead of host-local Date getters, so month and
  // day boundaries never drift off-by-one on a non-Kyiv device. getKyivDateParts
  // returns month as 1-12; convert to the 0-based form the Date constructor and
  // the window math expect.
  const kyivToday = getKyivDateParts(nowMs);
  const kyivYear = kyivToday.year;
  const kyivMonth = kyivToday.month - 1;
  const kyivDay = kyivToday.day;
  const { daysInMonth, daysPassed } = getCurrentMonthContext(new Date(nowMs));

  // `YYYY-MM` prefix of the current Kyiv month — the single window every
  // "цього місяця" aggregate below is clamped to.
  const kyivMonthPrefix = `${kyivYear}-${String(kyivMonth + 1).padStart(2, "0")}`;
  // Київський день-ключ «сьогодні» — межа минуле/сьогодні/майбутнє для
  // MonthStrip (стрічка місяця завжди Europe/Kyiv, не device-local:
  // ADR-0078 стосується особистих сутностей, не фінансових періодів).
  const todayKey = getKyivDayKey(nowMs);

  // Історія для лімітів і міжмісячних інсайтів: мережевий `realTx` (поточний
  // місяць) плюс SQLite-дзеркало (`useBankHistoryTx`), БЕЗ місячного clamp-у:
  // тижневий ліміт на межі місяців, разовий ліміт зі старим `createdAt` і
  // `useCoffeeLimitInsight` (два місяці) мають власні вікна, тож звузити тут
  // означало б їх зламати. Виключення застосовані, бо картка ліміту на
  // Плануванні теж їх застосовує: два числа про ті самі гроші мають збігатись.
  const historyTx = useBankHistoryTx(realTx);
  const insightTx = useMemo(
    () =>
      filterStatTransactions(
        withManualExpenses(historyTx, manualExpenses),
        excludedTxIds,
      ),
    [historyTx, manualExpenses, excludedTxIds],
  );
  // Підтверджені повернення (2026-11-29) і курси для валютних підписок.
  const { refundCredits, monthCredits, fxRates } = useRefundContext(
    historyTx,
    storage,
    kyivMonthPrefix,
  );
  // Правила «Завжди так для цього магазину» (2026-10-01). Бюджетні агрегати
  // й інсайти нижче читають категорію з мапи `txCategories`, тож віддаємо їм
  // ЕФЕКТИВНУ мапу: явні override-и плюс категорії, виведені правилами. Це
  // копія для читання, у слот вона не потрапляє. `insightTx` ширший за
  // `statTx` (без місячного clamp-у), тож одна мапа покриває обидва.
  const modelDecisions = useMerchantModelDecisions();
  const txCategories = useMemo(
    () =>
      withMerchantRuleOverrides(
        insightTx,
        explicitTxCategories,
        merchantRuleIndex,
        customCategories,
        modelDecisions,
      ),
    [
      insightTx,
      explicitTxCategories,
      merchantRuleIndex,
      customCategories,
      modelDecisions,
    ],
  );

  // Інсайт «Знайшов повторення» читає дзеркало з фіксованим вікном, а не
  // `realTx`: той після відповіді мережі лише поточний місяць, і щомісячні
  // платежі ловились би тільки до неї (`useRecurringHistory`).
  const recurringBank = useRecurringHistory(mono.fetchRange);
  const recurringTx = useMemo(
    () =>
      filterStatTransactions(
        withManualExpenses(recurringBank, manualExpenses),
        excludedTxIds,
      ),
    [recurringBank, manualExpenses, excludedTxIds],
  );

  // AI-DANGER: this clamp is what makes every "цього місяця" number on Огляд
  // actually mean the current month. Do not drop it — the Finyk selectors
  // carry no implicit window and `realTx` is not month-scoped. Full rationale
  // and the founder report it came from: `../../lib/monthWindow.ts`.
  const txForStats = useMemo(
    () =>
      filterToKyivMonth(
        withManualExpenses(realTx, manualExpenses),
        kyivMonthPrefix,
      ),
    [realTx, manualExpenses, kyivMonthPrefix],
  );

  const statTx = useMemo(
    () => filterStatTransactions(txForStats, excludedTxIds),
    [txForStats, excludedTxIds],
  );
  const spent = useMemo(
    () =>
      calcFinykSpendingTotal(statTx, {
        txSplits,
        txCategories,
        customCategories,
        refundCredits: monthCredits,
      }),
    [statTx, txSplits, txCategories, customCategories, monthCredits],
  );
  const monthlySummary = useMemo(
    () =>
      getMonthlySummary(txForStats, {
        excludedTxIds,
        txSplits,
        txCategories,
        customCategories,
        refundCredits: monthCredits,
      }),
    [
      txForStats,
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      monthCredits,
    ],
  );
  const income = monthlySummary.income;
  const todaySummary = useMemo(() => {
    const todayTransactions = txForStats.filter((tx) => {
      const ms = txEpochMs(tx);
      return ms != null && getKyivDayKey(ms) === todayKey;
    });
    return getMonthlySummary(todayTransactions, {
      excludedTxIds,
      txSplits,
    });
  }, [txForStats, excludedTxIds, txSplits, todayKey]);
  // Борг і підписку можна привʼязати й до ручного запису, тож залишки й
  // суми рахуються з того самого набору, що й картки в Плануванні.
  const linkableTx = useMemo(
    () => withManualExpenses(transactions, manualExpenses),
    [transactions, manualExpenses],
  );
  // Валютні рахунки й банки Monobank входять у капітал за поточним курсом
  // НБУ, який сервер дописав кожному з них (рішення власника 2026-12-16).
  const holdingFxRates = useMemo(
    () => monoHoldingFxRates([...foreignAccounts, ...(jars ?? [])]),
    [foreignAccounts, jars],
  );
  const assetsSummary = useMemo(
    () =>
      computeAssetsSummary({
        accounts: [
          ...accounts.filter(
            (a): a is Extract<typeof a, { _source: "monobank" }> =>
              a._source === "monobank",
          ),
          ...foreignAccounts,
        ].filter(
          (a): a is typeof a & { balance: number } =>
            typeof a.balance === "number",
        ),
        hiddenAccounts,
        // Увесь запис: тип, журнал і курс рахунку-активу теж визначають
        // вартість (спека finyk-savings-assets).
        manualAssets: (manualAssets || []).map(toDomainAsset),
        manualDebts,
        receivables,
        transactions: linkableTx,
        jars,
        cashOnHandMinor: cashBalanceMinor,
        fxRates: holdingFxRates,
      }),
    [
      accounts,
      foreignAccounts,
      hiddenAccounts,
      manualAssets,
      manualDebts,
      receivables,
      linkableTx,
      jars,
      cashBalanceMinor,
      holdingFxRates,
    ],
  );
  const monoTotal = assetsSummary.monoBalance + privatTotal;
  // §1.3: PrivatBank overdrafts used to vanish from «Пасиви» entirely.
  // `privatDebt` now goes through the same `getMonoTotals` creditLimit/
  // overdraft rule as Monobank's `totalLiabilities`.
  const totalDebt = assetsSummary.totalLiabilities + privatDebt;
  // Негривневі без курсу: у капітал не входять, банер їх називає.
  const nonUahManualAssetCount = useMemo(
    () => countExcludedManualAssets((manualAssets || []).map(toDomainAsset)),
    [manualAssets],
  );
  // «Відкладено за місяць»: внески − повернення в активах + чисте
  // поповнення власних гривневих банок (спека finyk-savings-assets).
  const savedThisMonth = useMemo(() => {
    const [y, m] = kyivMonthPrefix.split("-").map(Number) as [number, number];
    const next =
      m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    const jarAccountIds = (jars ?? [])
      .filter((j) => (j.currencyCode ?? 980) === 980)
      .flatMap((j) => (j.monoJarId ? [j.monoJarId] : []));
    return computeMonthlySaved({
      assets: manualAssets,
      from: `${kyivMonthPrefix}-01`,
      to: `${next}-01`,
      jarTransactions: transactions,
      jarAccountIds,
    });
  }, [manualAssets, kyivMonthPrefix, jars, transactions]);
  useEffect(() => {
    if (nonUahManualAssetCount > 0) {
      logger.warn(
        `[finyk/overview] ${nonUahManualAssetCount} non-UAH manual asset(s) excluded from networth (F17)`,
      );
    }
  }, [nonUahManualAssetCount]);
  const networth = assetsSummary.networth + privatTotal - privatDebt;

  useEffect(() => {
    if (loadingTx && realTx.length === 0) return;
    // Audit 05 F8: the prior `networth !== 0` guard silently dropped the
    // break-even snapshot — a real scenario after paying off a loan that
    // exactly matches current cash. `accounts.length > 0` is the real
    // "data available" gate; zero net worth is a legitimate data point.
    // Without a bank the manual assets/debts ARE the net worth: gating on bank
    // accounts alone meant «Динаміка капіталу» never got a point for a
    // manual-only user and disagreed with «Капітал» on the same screen.
    const manualOnlyData =
      clientInfo == null &&
      ((manualAssets?.length ?? 0) +
        (manualDebts?.length ?? 0) +
        (receivables?.length ?? 0) >
        0 ||
        cashBalanceMinor !== null);
    if (accounts.length > 0 || manualOnlyData) {
      saveNetworthSnapshot(networth);
    }
  }, [
    networth,
    loadingTx,
    realTx.length,
    accounts.length,
    clientInfo,
    manualAssets,
    manualDebts,
    receivables,
    cashBalanceMinor,
    saveNetworthSnapshot,
  ]);

  const hasAnyData = manualExpenses.length > 0 || realTx.length > 0;

  // Один прохід `calcLimitUsages` з вікном періоду кожного ліміту (місяць,
  // тиждень з понеділка, разовий від `createdAt`) по повній історії: та сама
  // арифметика, що на картці ліміту в Плануванні й у хабі. Рахунок по
  // місячному `statTx` ігнорував `period` і показував для тижневого ліміту
  // витрати всього місяця. Готові `pctRaw`/`overLimit` віддаються
  // `BudgetAlertsList` як є, без другого обчислення.
  const budgetAlerts = useMemo(
    () =>
      calcLimitUsages(budgets, insightTx, {
        txCategories,
        txSplits,
        customCategories,
        now: new Date(nowMs),
        refundCredits,
      }).filter((usage) => isBudgetAlert(usage.spent, usage.limit)),
    [
      budgets,
      insightTx,
      txCategories,
      txSplits,
      customCategories,
      nowMs,
      refundCredits,
    ],
  );

  // Підписки / борги / «мені винні» як один розклад — спільний хук із
  // Плануванням («Найближчі платежі» живуть там із 2026-09-03), тут він
  // живить рядок «регулярні» в «Місяць» і прогноз.
  const { subscriptionFlows, debtOutFlows, debtInFlows, plannedFlows } =
    useFlowSchedule({
      subscriptions,
      manualDebts,
      receivables,
      transactions: linkableTx,
      kyivYear,
      kyivMonth,
      kyivDay,
    });

  const planExpense = Number(monthlyPlan?.expense || 0);
  // "Has a plan" must reflect a real user-set monthly plan. It gates both the
  // plan progress bar and the day-budget number below.
  const hasExpensePlan = planExpense > 0;
  const dailyPlan = hasExpensePlan ? planExpense / daysInMonth : null;
  const currentYear = kyivYear;
  const currentMonth = kyivMonth;
  const monthFlows = useMemo(
    () =>
      [...subscriptionFlows, ...debtOutFlows, ...debtInFlows].filter(
        (f) =>
          f.daysLeft >= 0 &&
          f.dueDate &&
          f.dueDate <= new Date(currentYear, currentMonth + 1, 0),
      ),
    [subscriptionFlows, debtOutFlows, debtInFlows, currentYear, currentMonth],
  );

  const recurringOutThisMonth = monthFlows
    .filter(
      (f): f is typeof f & { amount: number } =>
        f.sign === "-" && typeof f.amount === "number",
    )
    .reduce((sum, f) => sum + f.amount, 0);
  const recurringInThisMonth = monthFlows
    .filter(
      (f): f is typeof f & { amount: number } =>
        f.sign === "+" && typeof f.amount === "number",
    )
    .reduce((sum, f) => sum + f.amount, 0);
  const unknownOutCount = monthFlows.filter(
    (f) => f.sign === "-" && f.amount === null,
  ).length;

  // Прогноз v2 (Фаза 2, PR-5): лінійна екстраполяція факту плюс заплановані
  // витрати, що ще не сталися цього місяця (`recurringOutThisMonth`, тобто
  // майбутні підписки й борги, не перетинається з `spent`, бо той рахує
  // тільки реальні транзакції). Стеля - наявні активи (`monoTotal`) плюс
  // очікувані надходження (`recurringInThisMonth`): прогноз не може обіцяти
  // витрату грошей, яких не буде звідки взяти.
  const linearProjectedSpend =
    daysPassed > 0 ? (spent / daysPassed) * daysInMonth : 0;
  const projectedSpendRaw = linearProjectedSpend + recurringOutThisMonth;
  const availableForSpend = monoTotal + recurringInThisMonth;
  const projectedSpendCapped = projectedSpendRaw > availableForSpend;
  const projectedSpend = projectedSpendCapped
    ? Math.max(0, availableForSpend)
    : projectedSpendRaw;

  // AI-DANGER: `dayBudget` is `null` — not a fallback number — when the user
  // has не задав місячний план. Do not resurrect a projected-spend fallback.
  //
  // AI-CONTEXT: it used to be `expenseTarget = planExpense > 0 ? planExpense
  // : projectedSpend`, and `projectedSpend` was itself
  // `spent / daysPassed * daysInMonth` (now `linearProjectedSpend` above,
  // before the recurring-flows addend and the available-funds cap PR-5
  // introduced). Substituting it makes `spent` the only real input, and the
  // whole expression collapses to
  //
  //     dayBudget ≈ spent · (daysInMonth − daysPassed)
  //                 ─────────────────────────────────────────
  //                 daysPassed · (daysInMonth − daysPassed + 1)
  //
  // i.e. on day 1 of a 31-day month `dayBudget ≈ spent · 30/31` — the card
  // literally told the user "ти можеш витратити сьогодні приблизно стільки,
  // скільки вже витратив". Founder saw «124 686 ₴/день · В нормі» over a
  // 128 842 ₴ month total on 1 серпня 2026 with «Денний план: не задано»
  // right below it. Same self-cancelling defect already documented for
  // `forecastTrendPct` below: a budget needs an independent reference
  // (a user plan), and without one there is no honest number to show — the
  // hero renders a "постав план" CTA instead.
  //
  // AI-DANGER: знаменник рахується на витратах ДО сьогодні, а не на місячних
  // `spent`. Причина — `remainingDays = daysInMonth − daysPassed + 1`, тобто
  // сьогодні ВХОДИТЬ у решту днів. Якби в чисельнику стояв повний `spent`,
  // сьогоднішня витрата вилітала б двічі: один раз амортизовано в самому
  // `dayBudget` і вдруге в `todayRemaining = dayBudget − todaySpent`. На
  // екрані це виглядало як «витратив 500 ₴ — залишок упав на 524 ₴»
  // (надлишок рівно `todaySpent / remainingDays`). Тепер `dayBudget` —
  // денна норма на початок дня: вона не смикається протягом доби, і саме
  // тому лишається чесним спільним знаменником стрічки (ADR-0079).
  const {
    dayPlan: dayBudget,
    todaySpent,
    unconvertedSubscriptions,
  } = getFinykDayPlan({
    transactions: txForStats,
    scheduleTransactions: linkableTx,
    subscriptions,
    manualDebts,
    receivables,
    planExpense,
    excludedTxIds: new Set(excludedTxIds),
    txSplits,
    txCategories,
    customCategories,
    nowMs,
    fxRates,
    refundCredits,
  });

  // `todayRemaining` — «Лишилось на сьогодні» (hero, рішення 2 спеки
  // finyk-hero-month-strip). `null` РІВНО тоді, коли `dayBudget === null`
  // (плану немає) — без цієї гілки `null − todaySpent` дав би у JS `-todaySpent`,
  // тобто без плану hero показав би бадьоре «−495 ₴ понад бюджет дня» замість
  // CTA «Постав план». З планом лишається живим протягом дня: зменшується з
  // кожною витратою сьогодні, може піти у мінус.
  const todayRemaining = dayBudget === null ? null : dayBudget - todaySpent;

  // Стрічка місяця (`MonthStrip`) — по одному елементу на кожен день місяця,
  // за тими самими правилами виключення, що дають `spent` вище
  // (`filterStatTransactions`/`excludedTxIds`, не дублюємо). `ratio` — ЗАВЖДИ
  // скінченне число 0…1+, ніколи `null`/`Infinity`/відʼємне: три режими
  // (канон finyk.md § Журнал рішень 2026-09-01, спека
  // finyk-hero-month-strip.md § Поверхня змін):
  //   1. план і `dayBudget > 0` — `ratio = spent / dayBudget`, `over120` на
  //      перевищенні 120% (акцент «перебору дня»);
  //   2. плану немає — відносна шкала `spent / maxMonthlySpend` (нема
  //      незалежного орієнтира для «перебору»), `over120` завжди `false`;
  //   3. план є, але `dayBudget ≤ 0` (місячний план уже перевитрачено —
  //      найімовірніший момент, коли на цей hero дивляться): ділити на
  //      `dayBudget` не можна (`spent / 0` → `Infinity`, `spent / −N` →
  //      відʼємне), тож та сама відносна шкала, а `over120 = spent > 0` —
  //      будь-яка витрата в цьому стані вже понад бюджет дня.
  const rawDailySpend = useMemo(
    () =>
      dailySpendSeries(
        txForStats,
        { year: kyivYear, month: kyivMonth + 1, daysInMonth },
        {
          excludedTxIds,
          txSplits,
          txCategories,
          customCategories,
          refundCredits: monthCredits,
        },
      ),
    [
      txForStats,
      kyivYear,
      kyivMonth,
      daysInMonth,
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      monthCredits,
    ],
  );
  const dailySpend = useMemo(() => {
    const maxMonthlySpend = rawDailySpend.reduce(
      (max, d) => Math.max(max, d.spent),
      0,
    );
    return rawDailySpend.map((d) => {
      if (hasExpensePlan && dayBudget !== null && dayBudget > 0) {
        const ratio = d.spent / dayBudget;
        return { ...d, ratio, over120: ratio > 1.2 };
      }
      // Без незалежного знаменника (без плану, або план перевитрачено й
      // dayBudget ≤ 0) — відносна шкала: дні порівнюються між собою, а не
      // проти бюджету. Порожній місяць (maxMonthlySpend === 0) дає
      // `ratio = 0` для всіх — ділення на нуль не робимо навмисно.
      const ratio = maxMonthlySpend > 0 ? d.spent / maxMonthlySpend : 0;
      return {
        ...d,
        ratio,
        over120: hasExpensePlan ? d.spent > 0 : false,
      };
    });
  }, [rawDailySpend, hasExpensePlan, dayBudget]);

  const showMonthForecast = daysPassed > 0 && projectedSpend > 0;
  // No `forecastTrendPct` here on purpose. It used to be
  // `spent / projectedSpend`, but `projectedSpend` is itself
  // `spent / daysPassed * daysInMonth`, so `spent` cancels and the value
  // collapsed to `daysPassed / daysInMonth` — a progress bar that tracked the
  // calendar while claiming to track spending. A forecast bar needs an
  // independent reference (a plan, or available funds) to mean anything.

  // `hasExpensePlan` (declared next to `planExpense` above) must reflect a
  // real user-set monthly plan. Otherwise the plan progress bar renders
  // "N% з плану 0 ₴" — a percentage against a zero plan — and the Hero status
  // claims "Понад 50% запланованого" with nothing planned.
  const spendPlanRatio = hasExpensePlan ? spent / planExpense : 0;

  const dateLabel = ucFirst(
    formatDayMonth(new Date(nowMs), { timeZone: KYIV_TIME_ZONE }),
  );

  return {
    // Mono state
    realTx,
    loadingTx,
    clientInfo,
    syncState,
    lastUpdated,
    monoError,
    monoRefresh,
    todayTransactions: statTx.filter((tx) => {
      const ms = txEpochMs(tx);
      return ms != null && getKyivDayKey(ms) === todayKey;
    }),
    // Computed values
    networth,
    capitalSources: [
      { label: "Ручні активи", amount: assetsSummary.manualAssetTotal },
      { label: "Готівка", amount: assetsSummary.cashOnHandTotal },
      { label: "Банки Monobank", amount: assetsSummary.jarsTotal },
      { label: "Мені винні", amount: assetsSummary.receivableTotal },
    ],
    monoTotal,
    totalDebt,
    nonUahManualAssetCount,
    daysInMonth,
    daysPassed,
    dayBudget,
    todayRemaining,
    dailySpend,
    todayKey,
    hasExpensePlan,
    spendPlanRatio,
    dateLabel,
    spent,
    unconvertedSubscriptions,
    income,
    savedThisMonth,
    todaySpent,
    todayIncome: todaySummary.incomeMinor / 100,
    dailyPlan,
    showMonthForecast,
    projectedSpend,
    projectedSpendCapped,
    planExpense,
    recurringOutThisMonth,
    recurringInThisMonth,
    unknownOutCount,
    // Collections
    networthHistory,
    budgetAlerts,
    statTx,
    insightTx,
    recurringTx,
    txCategories,
    txSplits,
    customCategories,
    refundCredits,
    plannedFlows,
    // First-insight banner
    hasAnyData,
  };
}
