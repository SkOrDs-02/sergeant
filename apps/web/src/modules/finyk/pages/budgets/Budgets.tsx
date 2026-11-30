import { getFinykDayPlan } from "../../lib/dayPlan";
import { useRefundContext } from "../../hooks/useRefundContext";
import { useMonthlySummaryWithRefunds } from "../../hooks/useMonthlySummaryWithRefunds";
import type { UseFlowScheduleParams } from "../../lib/flowSchedule";
import { useMemo, useState, useCallback, useEffect, useRef } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Skeleton, SkeletonBudgetBar } from "@shared/components/ui/Skeleton";
import { HIGHLIGHT_CLEAR_MS } from "@shared/lib/ui/timeouts";
import { motionScrollBehavior } from "@shared/lib/ui/motion";
import {
  DataState,
  type DataStateQueryLike,
} from "@shared/components/ui/DataState";
import { calcCategorySpent } from "../../utils";
import { calcLimitCategoryBreakdown } from "./limitCategorySpend";
import {
  currentKyivMonthPrefix,
  filterToKyivMonth,
} from "../../lib/monthWindow";
import { buildExpenseCategoryList } from "@sergeant/finyk-domain/domain/categories";
import {
  getLimitBudgets,
  getGoalBudgets,
  getCurrentMonthContext,
  getMonthlyPlanUsage,
  filterTransactionsForLimitPeriod,
  limitBudgetCategoryIds,
  projectMonthEndSpend,
  calcLimitBudgetSpent,
  refundCreditsForLimitPeriod,
} from "@sergeant/finyk-domain/domain/budget";
import { prepareFinykLimitSpendContext } from "@sergeant/finyk-domain/domain/limitPush";
import {
  manualExpenseToTransaction,
  withManualExpenses,
} from "@sergeant/finyk-domain/domain/transactions";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { MonthlyPlanCard } from "../../components/budgets/MonthlyPlanCard";
import {
  AddBudgetForm,
  type BudgetFormType,
} from "../../components/budgets/AddBudgetForm";
import { useLocalStorageState } from "@shared/hooks/useLocalStorageState";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { useToast } from "@shared/hooks/useToast";
import {
  trackEvent,
  ANALYTICS_EVENTS,
} from "../../../../core/observability/analytics";
import { readSignalContext } from "../../../../core/observability/valueSignalAttribution";
import { BudgetsLimitsSection } from "./BudgetsLimitsSection";
import { BudgetsGoalsSection } from "./BudgetsGoalsSection";
import { useProactiveAdvice } from "./useProactiveAdvice";
import { useClearCatParam } from "./useClearCatParam";
import { useBankHistoryTx } from "../../hooks/useBankHistoryTx";
import type { NewBudgetDraft } from "../../components/budgets/AddBudgetForm";
import type {
  Budget,
  Category,
  LimitBudget,
  Transaction,
  TxCategoriesMap,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { MonoJarDto } from "@shared/api";
import { messages } from "@shared/i18n/uk";
import { AddAction } from "@shared/components/ui/CornerAction";

// Mirrors `useStorage`'s MonthlyPlan shape (required income/expense/
// savings, each a raw input value). Replicated inline here to avoid
// importing the storage hook just for a type and to keep the slice
// interface decoupled from the hook's internal name.
type MonthlyPlan = {
  income: number | string;
  expense: number | string;
  savings: number | string;
};

const EMPTY_LIST: readonly unknown[] = [];
const EMPTY_JARS: MonoJarDto[] = [];
const EMPTY_MANUAL_EXPENSES: ManualExpense[] = [];

/** Що прокрутити й підсвітити, щойно відповідна секція розгорнута. */
type PendingFocus =
  { kind: "limit"; categoryId: string } | { kind: "goal"; id: string };

/**
 * Slice of `useMonobank` (after `useUnifiedFinanceData` merging) that the
 * Budgets page reads. Defined inline to avoid a circular type import on
 * the lazy-loaded page module.
 */
export interface BudgetsMonoSlice {
  realTx: Transaction[];
  loadingTx: boolean;
  transactions?: Transaction[];
  /** Банки Monobank юзера — для прогресу і дропдауна привʼязки цілі. */
  jars?: MonoJarDto[];
}

/**
 * Slice of `useStorage` that the Budgets page reads. Defined inline for
 * the same reason as {@link BudgetsMonoSlice}.
 */
export interface BudgetsStorageSlice {
  budgets: Budget[];
  setBudgets: Dispatch<SetStateAction<Budget[]>>;
  excludedTxIds: Set<string>;
  monthlyPlan: MonthlyPlan | null | undefined;
  setMonthlyPlan: Dispatch<SetStateAction<MonthlyPlan>>;
  txCategories: TxCategoriesMap;
  /**
   * Правила «Завжди так для цього магазину»: ліміти рахують витрати за тією ж
   * категорією, яку показує список операцій, тож правила підмішуються в
   * ефективну мапу категорій (див. `withMerchantRuleOverrides`).
   */
  merchantRuleIndex?: MerchantRuleIndex | undefined;
  txSplits: TxSplitsMap;
  customCategories: Category[] | undefined;
  subscriptions?: readonly unknown[];
  manualDebts?: readonly unknown[];
  receivables?: readonly unknown[];
  manualExpenses?: ManualExpense[];
  /** Підтверджені повернення: явне виключення + приховані (кредит повернення). */
  excludedStatTxIds?: readonly string[] | undefined;
  hiddenTxIds?: readonly string[] | undefined;
}

export interface BudgetsProps {
  mono: BudgetsMonoSlice;
  storage: BudgetsStorageSlice;
  showBalance?: boolean;
  focusLimitCategoryId?: string | null;
  /**
   * When true, the embedded `MonthlyPlanCard` auto-opens its inline
   * editor once. Set on the user's first Finyk entry by `FinykApp` via
   * `useModuleFirstRun`.
   */
  monthlyPlanFirstRunHint?: boolean;
  /** Позначає перший запуск як побачений, щойно редактор відкрився сам. */
  onDismissMonthlyPlanFirstRunHint?: () => void;
  /**
   * Блок «майбутнього» між планом і лімітами: найближчі платежі, підказки
   * про регулярні витрати, підписки (`PlanningSubscriptions`). Слот, а не
   * прямий імпорт: він живе на стані `useAssetsState`, який потребує
   * повних `mono`/`storage` — Планування читає лише свої зрізи, і
   * розширювати його типи заради сусіднього блоку не варто.
   */
  planningSlot?: ReactNode;
  /**
   * Пункт «Підписка» комбінованого пікера «Запланувати» (founder-UX audit
   * round 2, F2) делегує сюди — сама форма підписки живе всередині
   * `planningSlot` (`PlanningSubscriptions`), у ІНШОМУ `useAssetsState`-
   * інстансі, тож `Budgets` не може відкрити її напряму. `FinykApp` реалізує
   * цей колбек через `openSubscriptionSignal`-лічильник, переданий у
   * `PlanningSubscriptions`.
   */
  onAddSubscription?: () => void;
}

/**
 * Page shell for the Finyk Budgets tab. Composes:
 *   - {@link MonthlyPlanCard} — top-level plan vs fact summary
 *   - {@link BudgetsLimitsSection} — collapsible limits list
 *   - {@link BudgetsGoalsSection} — collapsible goals list
 *   - {@link AddBudgetForm} — inline create-new form
 *   - {@link useProactiveAdvice} — AI advice queries for at-risk limits
 *
 * `mono` and `storage` are passed in as opaque object bags because the
 * call-site (FinykApp) constructs them from many hooks; threading
 * per-field would change three more files. Each helper here picks out
 * exactly the slice it needs.
 */
export function Budgets({
  mono,
  storage,
  showBalance = true,
  focusLimitCategoryId = null,
  monthlyPlanFirstRunHint = false,
  onDismissMonthlyPlanFirstRunHint,
  planningSlot,
  onAddSubscription,
}: BudgetsProps) {
  // Перший запуск одноразовий: редактор плану відкрився сам, і цього досить.
  useEffect(() => {
    if (monthlyPlanFirstRunHint) onDismissMonthlyPlanFirstRunHint?.();
  }, [monthlyPlanFirstRunHint, onDismissMonthlyPlanFirstRunHint]);
  const toast = useToast();
  const { realTx: networkTx, loadingTx, jars = EMPTY_JARS } = mono;
  // Мережа дає лише поточний місяць: історію для вікон лімітів добирає дзеркало.
  const realTx = useBankHistoryTx(networkTx);
  const {
    budgets,
    setBudgets,
    excludedTxIds,
    monthlyPlan,
    setMonthlyPlan,
    txCategories: explicitTxCategories,
    merchantRuleIndex,
    txSplits,
    customCategories,
    manualExpenses = EMPTY_MANUAL_EXPENSES,
  } = storage;

  const nowMs = useKyivDayNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const { monthStart, daysPassed, daysInMonth } = getCurrentMonthContext(now);

  // Manual expenses/income live in storage (LS + React state), not in the
  // bank tx stream — the fact-vs-plan selectors below must merge them in
  // explicitly, or a manually-added salary/expense never moves the Plan
  // card's progress. Mirrors the merge pattern `useOverviewData` uses for
  // Overview's own income/spent totals.
  const manualExpenseTxs = useMemo(
    () => manualExpenses.map((e) => manualExpenseToTransaction(e)),
    [manualExpenses],
  );

  // AI-DANGER: план і ліміти — місячні, тож факт мусить рахуватись рівно за
  // поточний київський місяць. `realTx` не є month-scoped (mirror-overlay), а
  // `getMonthlySummary` / `calcCategorySpent` не мають вбудованого вікна —
  // без цього клампу картка Плану показувала all-time суми. Повний контекст:
  // `../../lib/monthWindow.ts`.
  const kyivMonthPrefix = useMemo(() => currentKyivMonthPrefix(now), [now]);

  const allTx = useMemo(
    () =>
      manualExpenseTxs.length > 0 ? [...realTx, ...manualExpenseTxs] : realTx,
    [realTx, manualExpenseTxs],
  );

  const txForStats = useMemo(
    () => filterToKyivMonth(allTx, kyivMonthPrefix),
    [allTx, kyivMonthPrefix],
  );

  /**
   * Exclusion-filtered but NOT month-clamped.
   *
   * AI-DANGER: limit budgets must be scored against this list, not the
   * month-clamped one. `LimitBudget.period` is `month | week | one_time`, and
   * `filterTransactionsForLimitPeriod` applies its own window — a `week`
   * budget looked at on a Wednesday 2-го числа starts on Monday of the
   * previous month, and `one_time` starts at `budget.createdAt`, arbitrarily
   * far back. Pre-clamping to the current month silently drops those rows and
   * understates spend against the limit. Для цього `realTx` вище доповнено
   * дзеркалом (`useBankHistoryTx`): мережа після відповіді тримає лише
   * поточний місяць, і без дзеркала вікна тижня/разового ліміту порожніли.
   *
   * Підготовка (виключені зі статистики + правила мерчанта) і сума по
   * ліміту доменні (`limitPush.ts`, Ф-4 (б)): ті самі функції рахує
   * серверний push 80 % і 100 %, тож число на картці й у push одне.
   * `txCategories` — ефективна мапа лише для читання агрегаторами.
   */
  const { statTx: allStatTx, txCategories } = useMemo(
    () =>
      prepareFinykLimitSpendContext({
        transactions: allTx,
        excludedTxIds,
        txCategories: explicitTxCategories,
        merchantRuleIndex,
        customCategories,
      }),
    [
      allTx,
      excludedTxIds,
      explicitTxCategories,
      merchantRuleIndex,
      customCategories,
    ],
  );

  // Підтверджені повернення й курси для валютних підписок (2026-11-29).
  const { refundCredits, monthCredits, fxRates } = useRefundContext(
    realTx,
    storage,
    kyivMonthPrefix,
  );
  const monthlySummary = useMonthlySummaryWithRefunds({
    transactions: txForStats,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits: monthCredits,
  });
  // Похідні числа плану (факт, Δ, накопичення) — з точних копійок, а не з
  // округлених гривень (канон finyk.md § 6.1): 2000,60 − 250,30 = 1750,30 →
  // «−1 750», а не «−1 751». Округлює лише показ (`Money`).
  const factIncome = monthlySummary.incomeMinor / 100;
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  // Тип, з яким відкриється `AddBudgetForm` — обирається пунктом
  // «Ліміт» / «Ціль» комбінованого пікера «Запланувати» (F2).
  const [formType, setFormType] = useState<BudgetFormType>("limit");
  const expenseCategoryList = useMemo(
    () => buildExpenseCategoryList(customCategories, { excludeIncome: false }),
    [customCategories],
  );
  const limitBudgets = useMemo(() => getLimitBudgets(budgets), [budgets]);
  const goalBudgets = useMemo(() => getGoalBudgets(budgets), [budgets]);
  // Both branches read the unclamped list on purpose: limit budgets carry
  // their own period window (see `allStatTx`), and goal budgets accumulate
  // across the whole history — neither is a "цього місяця" number.
  //
  // Результат кешується по обʼєкту ліміту: секція рахує факт кожного ліміту
  // тричі за рендер (лічильник «перевищено», картка, проактивна порада), а
  // кожен підрахунок — прохід по всій історії. `limitBudgets` стабільні між
  // рендерами (memo від `budgets`), тож кеш живе рівно доти, доки не змінились
  // дані або «зараз».
  const computeSpent = useCallback(
    (budget: Budget): number =>
      budget.type !== "limit"
        ? calcCategorySpent(
            allStatTx,
            "",
            txCategories,
            txSplits,
            customCategories,
          )
        : // `calcLimitBudgetSpent`, а не `calcCategorySpent`: ліміт живе в
          // словнику MCC, а ручна витрата — у детальнішій ручній таксономії,
          // і кілька її слагів (`groceries`, `cafe`, `tech`) мають ІНШИЙ
          // канонічний id. Буквальне порівняння id давало нуль у ліміті при
          // видимих витратах в Аналітиці — див. `./limitCategorySpend.ts`.
          calcLimitBudgetSpent(budget, allStatTx, {
            txCategories,
            txSplits,
            customCategories,
            now,
            refundCredits,
          }),
    [customCategories, now, allStatTx, txCategories, txSplits, refundCredits],
  );
  const limitSpentByBudget = useMemo(
    () => new Map(limitBudgets.map((b) => [b, computeSpent(b)] as const)),
    [limitBudgets, computeSpent],
  );
  const calcSpent = useCallback(
    (budget: Budget): number =>
      limitSpentByBudget.get(budget as LimitBudget) ?? computeSpent(budget),
    [limitSpentByBudget, computeSpent],
  );
  // Розбивка факту комбо-ліміту по категоріях — те саме period-вікно, що й
  // calcSpent; секція викликає її лише для лімітів із 2+ категоріями.
  const calcLimitBreakdown = useCallback(
    (budget: LimitBudget) =>
      calcLimitCategoryBreakdown(
        filterTransactionsForLimitPeriod(allStatTx, budget, now),
        limitBudgetCategoryIds(budget),
        txCategories,
        txSplits,
        customCategories,
        refundCreditsForLimitPeriod(refundCredits, budget, now),
      ),
    [customCategories, now, allStatTx, txCategories, txSplits, refundCredits],
  );
  const planIncome = Number(monthlyPlan?.income || 0);
  const planExpense = Number(monthlyPlan?.expense || 0);
  const planSavings = Number(monthlyPlan?.savings || 0);

  const totalExpenseFact = monthlySummary.spentMinor / 100;
  const factSavings =
    (monthlySummary.incomeMinor - monthlySummary.spentMinor) / 100;
  // Прогноз з точних копійок (Р7-Р8), не з округленого `totalExpenseFact`.
  const forecastExpense = projectMonthEndSpend(
    monthlySummary.spentMinor / 100,
    daysPassed,
    daysInMonth,
  );

  // Per-(month, category) dismissed-advice registry. Persisted under a
  // dedicated localStorage namespace so it survives reloads but doesn't
  // collide with the 24h proactive-advice cache. Value is the dismissed
  // text itself — when React Query returns a *different* text (next
  // month, manual refetch), the card shows the advice again automatically.
  const [dismissedAdvice, setDismissedAdvice] = useLocalStorageState<
    Record<string, string>
  >("finyk_proactive_dismissed_v1", {});

  // Collapsible state for Limits / Goals sections. Default closed per
  // product feedback (списком із можливістю згорнути, згорнуто за замовчуванням).
  // Persist last choice to localStorage so the user's open/closed pref
  // survives reloads and tab switches; still resets to closed only on
  // first ever visit.
  const [limitsOpen, setLimitsOpen] = useLocalStorageState<boolean>(
    "finyk_budgets_limits_open_v1",
    false,
  );
  const [goalsOpen, setGoalsOpen] = useLocalStorageState<boolean>(
    "finyk_budgets_goals_open_v1",
    false,
  );
  const toggleLimits = useCallback(() => {
    setLimitsOpen((v) => !v);
  }, [setLimitsOpen]);

  // Якщо прийшов deep-link з Hub-інсайту (`#budgets?cat=…`), розгортаємо
  // секцію лімітів ОДИН раз, просимо потрібну картку проскролитись у вʼюпорт
  // і прибираємо `cat` з URL (replace, без запису в історії). Раніше ефект
  // залежав від `limitsOpen` і розгортав секцію щоразу, тож її неможливо було
  // згорнути. Той самий механізм підсвітки (3 с) обслуговує й щойно додані
  // ліміт чи ціль.
  const limitCardRefs = useRef(new Map<string, HTMLDivElement | null>());
  const goalCardRefs = useRef(new Map<string, HTMLDivElement | null>());
  const [highlightedCategoryId, setHighlightedCategoryId] = useState<
    string | null
  >(null);
  const [highlightedGoalId, setHighlightedGoalId] = useState<string | null>(
    null,
  );
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null);
  const clearCatParam = useClearCatParam();
  const handledFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusLimitCategoryId) {
      handledFocusRef.current = null;
      return;
    }
    if (handledFocusRef.current === focusLimitCategoryId) return;
    handledFocusRef.current = focusLimitCategoryId;
    setLimitsOpen(true);
    setPendingFocus({ kind: "limit", categoryId: focusLimitCategoryId });
    clearCatParam();
  }, [focusLimitCategoryId, setLimitsOpen, clearCatParam]);
  useEffect(() => {
    if (!pendingFocus) return;
    if (!(pendingFocus.kind === "limit" ? limitsOpen : goalsOpen)) return;
    // Дочекатись рендеру картки після відкриття секції.
    const raf = requestAnimationFrame(() => {
      const node =
        pendingFocus.kind === "limit"
          ? limitCardRefs.current.get(pendingFocus.categoryId)
          : goalCardRefs.current.get(pendingFocus.id);
      if (node) {
        node.scrollIntoView?.({
          behavior: motionScrollBehavior(),
          block: "center",
        });
        if (pendingFocus.kind === "limit") {
          setHighlightedCategoryId(pendingFocus.categoryId);
        } else {
          setHighlightedGoalId(pendingFocus.id);
        }
      }
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingFocus, limitsOpen, goalsOpen]);
  useEffect(() => {
    if (!highlightedCategoryId) return;
    const t = setTimeout(
      () => setHighlightedCategoryId(null),
      HIGHLIGHT_CLEAR_MS,
    );
    return () => clearTimeout(t);
  }, [highlightedCategoryId]);
  useEffect(() => {
    if (!highlightedGoalId) return;
    const t = setTimeout(() => setHighlightedGoalId(null), HIGHLIGHT_CLEAR_MS);
    return () => clearTimeout(t);
  }, [highlightedGoalId]);
  const toggleGoals = useCallback(() => {
    setGoalsOpen((v) => !v);
  }, [setGoalsOpen]);
  const dismissAdvice = useCallback(
    (categoryKey: string, monthKey: string, text: string) => {
      if (!text) return;
      setDismissedAdvice((prev) => ({
        ...prev,
        [`${monthKey}_${categoryKey}`]: text,
      }));
    },
    [setDismissedAdvice],
  );

  const { proactiveItems, proactiveAdvice, proactiveLoading } =
    useProactiveAdvice({
      limitBudgets,
      calcSpent,
      customCategories,
      now,
    });

  // Item #8 round-13: AddBudgetForm власняє форм-state через `useApiForm` +
  // zod (дві окремі схеми для limit/goal); калл-сайт лиш отримує normalized
  // draft із вже перевіреними number-ами. dedup-чек (`Ліміт для цієї
  // категорії вже існує`) живе в схемі через superRefine із closure на
  // `existingBudgets`, тож результат отриманий тут вже безпечно додавати без
  // додаткової валідації.
  const handleAddBudget = useCallback(
    (draft: NewBudgetDraft) => {
      const newId = crypto.randomUUID();
      setBudgets((b) => [
        ...b,
        draft.type === "goal"
          ? // Нова ціль стартує з порожнього логу поповнень — savedAmount
            // більше не вводиться при створенні (goal-progress-auto-sync).
            {
              ...draft,
              id: newId,
              savedAmount: 0,
              contributions: [],
            }
          : { ...draft, id: newId },
      ]);
      // Хвиля 2: подія переюзана як є — додані лише поля атрибуції петлі,
      // щоб «бюджет після сигналу про перевитрату» став вимірюваним без
      // нової події і без ренейму наявної.
      trackEvent(ANALYTICS_EVENTS.BUDGET_SET, {
        ...(draft.type === "limit"
          ? {
              type: "limit",
              categoryId: draft.categoryId,
              categoryCount: draft.categoryIds.length,
            }
          : { type: "goal" }),
        ...readSignalContext("finyk"),
      });
      setShowForm(false);
      // Секції «Ліміти» / «Цілі» типово згорнуті: без розгортання новачок
      // бачив би лише лічильник «(1)». Розгортаємо потрібну, прокручуємо до
      // нового елемента й підсвічуємо його.
      if (draft.type === "limit") {
        setLimitsOpen(true);
        setPendingFocus({
          kind: "limit",
          categoryId: draft.categoryIds[0] ?? draft.categoryId,
        });
        toast.success("Ліміт додано.");
      } else {
        setGoalsOpen(true);
        setPendingFocus({ kind: "goal", id: newId });
        toast.success("Ціль додано.");
      }
    },
    [setBudgets, setShowForm, setLimitsOpen, setGoalsOpen, toast],
  );

  const handleCancelForm = useCallback(() => {
    setShowForm(false);
  }, [setShowForm]);

  // Пункти комбінованого пікера «Запланувати» (F2): «Ліміт»/«Ціль»
  // відкривають ЦЮ форму на потрібній вкладці, «Підписка» делегує в
  // `onAddSubscription` (форма підписки живе в іншому React-піддереві —
  // `PlanningSubscriptions`, див. коментар на `BudgetsProps.onAddSubscription`).
  const openBudgetForm = useCallback(
    (type: BudgetFormType) => {
      setFormType(type);
      setShowForm(true);
    },
    [setFormType, setShowForm],
  );

  // Форма зʼявляється внизу сторінки: без прокрутки й фокуса людина не бачила,
  // що «Ліміт»/«Ціль» щось відкрили. Прокручуємо до форми й ставимо фокус на
  // перше поле (без повторної прокрутки браузером).
  const formWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!showForm) return;
    const el = formWrapRef.current;
    if (!el) return;
    el.scrollIntoView?.({
      behavior: motionScrollBehavior(),
      block: "center",
    });
    el.querySelector<HTMLElement>(
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
    )?.focus({ preventScroll: true });
  }, [showForm, formType]);

  // DataState contract: `data === undefined` triggers the skeleton slot.
  // First-paint of the Budgets page treats "loading and no realTx yet" as
  // initial-load; once data lands we keep rendering even on background
  // refetches so the page never blanks out.
  const budgetsQuery: DataStateQueryLike<readonly Transaction[]> = {
    data: loadingTx && realTx.length === 0 ? undefined : realTx,
    isLoading: loadingTx,
  };

  const budgetsLoadingSkeleton = (
    <div
      className="flex-1 overflow-y-auto px-5 pt-4 page-tabbar-pad space-y-3 max-w-4xl mx-auto w-full"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Shape-aware: header bar + 3 budget rows so the layout doesn't
          reflow when data lands. */}
      <Skeleton className="h-28 rounded-panel" />
      <SkeletonBudgetBar />
      <SkeletonBudgetBar className="opacity-80" />
      <SkeletonBudgetBar className="opacity-60" />
    </div>
  );

  const {
    remaining: remaining2,
    pctExpense,
    isOver,
  } = getMonthlyPlanUsage(
    { planIncome, planExpense, totalFact: totalExpenseFact },
    now,
  );

  // Денна норма і її дні — з того самого селектора, що й «Лишилось на
  // сьогодні» в Огляді (ADR-0079, рішення власника 2026-11-21, logic-44).
  // `safePerDay`/`daysLeft` з `getMonthlyPlanUsage` сюди не йдуть: там
  // стара формула без регулярних потоків і дні без сьогодні.
  //
  // Мемо, бо `getFinykDayPlan` збирає розклад підписок і боргів з усієї
  // історії й двічі проходить місяць; без нього він біг на кожен рендер
  // сторінки (відкриття секції, чернетка форми, тост), а масиви
  // `withManualExpenses` / `new Set(...)` щоразу були новими.
  const subscriptions = storage.subscriptions;
  const manualDebts = storage.manualDebts;
  const receivables = storage.receivables;
  const scheduleSourceTx = mono.transactions ?? networkTx;
  const nowTimestamp = now.getTime();
  const { dayPlan, remainingDays, unconvertedSubscriptions } = useMemo(
    () =>
      getFinykDayPlan({
        transactions: allTx,
        // Розклад підписок/боргів — з того самого набору, що й `linkableTx` Огляду.
        scheduleTransactions: withManualExpenses(
          scheduleSourceTx,
          manualExpenses,
        ),
        planExpense,
        excludedTxIds: new Set(excludedTxIds),
        txSplits,
        txCategories,
        customCategories,
        nowMs: nowTimestamp,
        fxRates,
        refundCredits,
        subscriptions: (subscriptions ??
          EMPTY_LIST) as UseFlowScheduleParams["subscriptions"],
        manualDebts: (manualDebts ??
          EMPTY_LIST) as UseFlowScheduleParams["manualDebts"],
        receivables: (receivables ??
          EMPTY_LIST) as UseFlowScheduleParams["receivables"],
      }),
    [
      allTx,
      scheduleSourceTx,
      manualExpenses,
      planExpense,
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      nowTimestamp,
      subscriptions,
      manualDebts,
      receivables,
      fxRates,
      refundCredits,
    ],
  );

  return (
    // See comment in Overview.tsx — FinykApp's tab body is a vertical
    // flex chain, so `<DataState>`'s wrapper div needs to participate in
    // it (`flex-1 flex flex-col min-h-0`) for the inner `flex-1
    // overflow-y-auto` scroller to size against the viewport. Without
    // these classes the page becomes unscrollable on Budgets too.
    <DataState
      query={budgetsQuery}
      skeleton={budgetsLoadingSkeleton}
      className="flex-1 flex flex-col min-h-0"
    >
      {() => (
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
            <h1 className="text-style-headline text-text">
              {messages.finykRedesign.planningTitle}
            </h1>
            <MonthlyPlanCard
              monthlyPlan={monthlyPlan}
              onChangeMonthlyPlan={setMonthlyPlan}
              showBalance={showBalance}
              planIncome={planIncome}
              planExpense={planExpense}
              planSavings={planSavings}
              totalExpenseFact={totalExpenseFact}
              factIncome={factIncome}
              factSavings={factSavings}
              remaining={remaining2}
              safePerDay={dayPlan ?? 0}
              pctExpense={pctExpense}
              isOver={isOver}
              daysLeft={remainingDays}
              forecastExpense={forecastExpense}
              firstRunHint={monthlyPlanFirstRunHint}
            />

            {unconvertedSubscriptions > 0 && (
              <p
                data-testid="plan-day-no-rate"
                className="-mt-4 text-style-caption text-muted"
              >
                {messages.finykRedesign.dayPlanNoRate}
              </p>
            )}

            {planningSlot}

            <BudgetsLimitsSection
              limitsOpen={limitsOpen}
              toggleLimits={toggleLimits}
              monthStart={monthStart}
              now={now}
              limitBudgets={limitBudgets}
              budgets={budgets}
              setBudgets={setBudgets}
              showBalance={showBalance}
              editIdx={editIdx}
              setEditIdx={setEditIdx}
              customCategories={customCategories}
              expenseCategoryList={expenseCategoryList}
              calcSpent={calcSpent}
              calcBreakdown={calcLimitBreakdown}
              proactiveItems={proactiveItems}
              proactiveAdvice={proactiveAdvice}
              proactiveLoading={proactiveLoading}
              dismissedAdvice={dismissedAdvice}
              dismissAdvice={dismissAdvice}
              highlightedCategoryId={highlightedCategoryId}
              limitCardRefs={limitCardRefs}
              toast={toast}
            />

            <BudgetsGoalsSection
              goalsOpen={goalsOpen}
              toggleGoals={toggleGoals}
              goalBudgets={goalBudgets}
              budgets={budgets}
              setBudgets={setBudgets}
              showBalance={showBalance}
              editIdx={editIdx}
              setEditIdx={setEditIdx}
              now={now}
              toast={toast}
              jars={jars}
              highlightedGoalId={highlightedGoalId}
              goalCardRefs={goalCardRefs}
            />

            {showForm && (
              <div ref={formWrapRef}>
                <AddBudgetForm
                  existingBudgets={budgets}
                  expenseCategoryList={expenseCategoryList}
                  jars={jars}
                  initialType={formType}
                  onSubmit={handleAddBudget}
                  onCancel={handleCancelForm}
                />
              </div>
            )}
            {/* «+ Додати» (`AddAction`, підпис `messages.actions.add`) -
                кутова кнопка з аркушем «Підписка / Ліміт / Ціль»
                (redesign v3.2, позиція 03): одна дія на екран, без другого
                тригера внизу списку. */}
            {!showForm && (
              <AddAction
                sources={[
                  {
                    id: "subscription",
                    label: messages.finyk.planning.addSubscription,
                    hint: messages.finyk.planning.addSubscriptionDescription,
                    onSelect: () => onAddSubscription?.(),
                  },
                  {
                    id: "limit",
                    label: messages.finyk.planning.addLimitLabel,
                    hint: messages.finyk.planning.addLimitDescription,
                    onSelect: () => openBudgetForm("limit"),
                  },
                  {
                    id: "goal",
                    label: messages.finyk.planning.addGoalLabel,
                    hint: messages.finyk.planning.addGoalDescription,
                    onSelect: () => openBudgetForm("goal"),
                  },
                ]}
              />
            )}
          </div>
        </div>
      )}
    </DataState>
  );
}
