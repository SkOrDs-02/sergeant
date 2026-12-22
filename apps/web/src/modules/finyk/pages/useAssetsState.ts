import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isMonoDebt } from "../utils";
import {
  monoHoldingFxRates,
  monoMinorToUahMinor,
} from "@sergeant/finyk-domain/lib/accounts";
import {
  computeAssetsSummary,
  countExcludedManualAssets,
  filterVisibleAccounts,
} from "@sergeant/finyk-domain/domain/assets/aggregates";
import type { CashFlowOptions } from "@sergeant/finyk-domain/domain/cashOnHand";
import type { CashFlowOptionKey } from "../lib/cashFlowOptions";
import { toDomainAsset } from "../lib/manualAssetAdapter";
import { computeFinykSchedule, startOfToday } from "../lib/upcomingSchedule";
import { useDebtAutoLink } from "../hooks/useDebtAutoLink";
import { motionScrollBehavior } from "@shared/lib/ui/motion";
import type { AssetKind } from "./AssetKindChoice";
import type { MonoAccount } from "@sergeant/finyk-domain/lib/accounts";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { withManualExpenses } from "@sergeant/finyk-domain/domain/transactions";
import {
  EMPTY_NEW_SUBSCRIPTION,
  type NewSubscriptionFields,
} from "../lib/subscriptionFormSave";

// AI-NOTE: Props mirror the original Assets component signature from FinykApp.
// The original component was untyped; we use loose structural types here to
// preserve backwards compatibility without introducing strict coupling.
//
// `storage` lists only the slice of `useStorage()` that this hook actually
// destructures — keeping the prop honest about its real surface and letting
// tests / alternate callers supply lightweight stand-ins without satisfying
// the full 47-field hook signature.
type StorageSlice = Pick<
  ReturnType<typeof import("../hooks/useStorage").useStorage>,
  | "hiddenAccounts"
  | "toggleHideAccount"
  | "manualAssets"
  | "setManualAssets"
  | "manualDebts"
  | "setManualDebts"
  | "receivables"
  | "setReceivables"
  | "setLinkedTxRole"
  | "subscriptions"
  | "setSubscriptions"
  | "updateSubscription"
  | "addSubscriptionFromRecurring"
  | "dismissedRecurring"
  | "dismissRecurring"
  | "excludedTxIds"
  | "monoDebtLinkedTxIds"
  | "toggleMonoDebtTx"
  | "customCategories"
  | "manualExpenses"
> &
  // «Готівка на руках» (ADR-0076): необовʼязкова, щоб тестові стенди без
  // неї рендерили Активи як раніше.
  Partial<
    Pick<
      ReturnType<typeof import("../hooks/useStorage").useStorage>,
      | "cashOnHand"
      | "cashBalanceMinor"
      | "createCashOnHand"
      | "setCashActualAmount"
      // Мутації для «Внести платіж» (IW3 п.1); без них кнопки платежу немає.
      | "addManualExpense"
      | "removeManualExpense"
    >
  > & {
    // Рух готівки у зворотний бік (IW3 п.6): `useStorage` ці поля поки не
    // віддає (див. `lib/cashFlowOptions.ts`), тож тут вони лише опційні.
    cashFlowOptions?: CashFlowOptions | undefined;
    cashDepositTxIds?: ReadonlySet<string> | undefined;
    toggleCashIgnoreDeposit?: ((txId: string) => void) | undefined;
    setCashFlowOption?:
      ((key: CashFlowOptionKey, value: boolean) => void) | undefined;
  };

type AccountLike = Partial<MonoAccount> & {
  id?: string | undefined;
  balance?: number | undefined;
  currencyCode?: number | undefined;
  [extra: string]: unknown;
};

/** Loose duck-typed jar shape — mirrors `MonoJarDto` fields this hook reads. */
export type JarLike = {
  id?: string | undefined;
  monoJarId?: string | undefined;
  title?: string | null | undefined;
  balance?: number | null | undefined;
  goal?: number | null | undefined;
  currencyCode?: number | undefined;
  [extra: string]: unknown;
};

export type AssetsProps = {
  mono: {
    accounts: AccountLike[];
    /** Валютні рахунки Monobank: у капіталі за курсом НБУ з `fxRate`. */
    foreignAccounts?: readonly AccountLike[] | undefined;
    transactions: readonly Transaction[];
    loadingTx?: boolean;
    error?: unknown;
    refetchTransactions?: () => void;
    jars?: readonly JarLike[] | undefined;
    /** Дотягує банківський діапазон у дзеркало (`useMonobankWebhook`). */
    fetchRange?: ((from: string, to: string) => Promise<unknown>) | undefined;
  };
  storage: StorageSlice;
  showBalance?: boolean;
  initialOpenDebt?: boolean;
  initialOpenSubscriptions?: boolean;
  /** Відкрити оверлей підключення Monobank (порожня група карток). */
  onConnectBank?: (() => void) | undefined;
};

export type SectionOpenState = {
  subscriptions: boolean;
  assets: boolean;
  liabilities: boolean;
};

export function useAssetsState({
  mono,
  storage,
  showBalance = true,
  initialOpenDebt = false,
  initialOpenSubscriptions = false,
}: AssetsProps) {
  const {
    accounts: uahAccounts,
    foreignAccounts,
    transactions,
    loadingTx,
    error,
    refetchTransactions,
    jars,
  } = mono;
  // Валютні рахунки стоять у списку карток поруч із гривневими і входять у
  // капітал за курсом НБУ (рішення власника 2026-12-16).
  const accounts = useMemo(
    () => [...uahAccounts, ...(foreignAccounts ?? [])],
    [uahAccounts, foreignAccounts],
  );
  const {
    hiddenAccounts,
    toggleHideAccount,
    manualAssets,
    setManualAssets,
    manualDebts,
    setManualDebts,
    receivables,
    setReceivables,
    setLinkedTxRole,
    subscriptions,
    setSubscriptions,
    updateSubscription,
    addSubscriptionFromRecurring,
    dismissedRecurring,
    dismissRecurring,
    excludedTxIds,
    monoDebtLinkedTxIds,
    toggleMonoDebtTx,
    customCategories,
    manualExpenses,
    cashBalanceMinor = null,
  } = storage;

  const linkableTransactions = useMemo(
    () => withManualExpenses(transactions, manualExpenses),
    [manualExpenses, transactions],
  );

  // Level 2 (2026-09-11): застосовує `Debt.autoLinkKeyword` до щойно
  // завантаженого стану. Тут, а не в `AssetsLiabilitiesSection`, бо саме
  // тут обидва входи (`manualDebts`, `linkableTransactions`) уже в
  // пам'яті — нового fetch-у ефект не потребує.
  useDebtAutoLink(manualDebts, linkableTransactions, setLinkedTxRole);

  const [showAssetForm, setShowAssetForm] = useState(false);
  const [showDebtForm, setShowDebtForm] = useState(initialOpenDebt);
  const [showRecvForm, setShowRecvForm] = useState(false);
  const [showSubForm, setShowSubForm] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  const [editingRecvId, setEditingRecvId] = useState<string | null>(null);
  const [newAsset, setNewAsset] = useState({
    name: "",
    amount: "",
    currency: "UAH",
    emoji: "\u{1F4B0}",
  });
  const [newDebt, setNewDebt] = useState({
    name: "",
    emoji: "\u{1F4B8}",
    totalAmount: "",
    dueDate: "",
    autoLinkKeyword: "",
  });
  const [newRecv, setNewRecv] = useState({
    name: "",
    emoji: "\u{1F464}",
    amount: "",
    note: "",
    dueDate: "",
  });
  const [newSub, setNewSub] = useState<NewSubscriptionFields>(
    EMPTY_NEW_SUBSCRIPTION,
  );
  type TxPicker =
    | { type: "sub"; subId: string }
    | { type: "recv"; id: string }
    | { type: "debt"; id: string }
    | { type: "monoDebt"; id: string }
    | null;
  const [txPicker, setTxPicker] = useState<TxPicker>(null);
  // Актив, до поля курсу якого треба дістатись (дія «Вказати курс» на
  // банері виключеного валютного активу, IW3 п.7).
  const [rateFocusAssetId, setRateFocusAssetId] = useState<string | null>(null);
  const [open, setOpen] = useState<SectionOpenState>({
    subscriptions: initialOpenSubscriptions,
    assets: false,
    liabilities: initialOpenDebt,
  });
  const assetFormRef = useRef<HTMLElement | null>(null);
  const assetNameInputRef = useRef<HTMLInputElement | null>(null);
  const debtFormRef = useRef<HTMLElement | null>(null);
  const debtNameInputRef = useRef<HTMLInputElement | null>(null);

  // Поточний курс НБУ, який сервер дописав валютним рахункам і банкам.
  const fxRates = useMemo(
    () => monoHoldingFxRates([...accounts, ...(jars ?? [])]),
    [accounts, jars],
  );

  const monoAccounts = accounts as MonoAccount[];
  const assetsSummary = computeAssetsSummary({
    accounts: monoAccounts,
    hiddenAccounts,
    // Увесь запис, а не вибрані поля: тип, журнал і курс рахунку-активу
    // (спека finyk-savings-assets) теж визначають вартість.
    manualAssets: manualAssets.map(toDomainAsset),
    manualDebts,
    receivables,
    transactions,
    jars: (jars ?? []).map((j) => ({
      id: j.monoJarId ?? j.id,
      title: j.title,
      balance: j.balance,
      goal: j.goal,
      currencyCode: j.currencyCode,
    })),
    cashOnHandMinor: cashBalanceMinor,
    fxRates,
  });
  const {
    monoBalance: monoTotal,
    monoDebt: monoTotalDebt,
    totalLiabilities: totalDebt,
    receivableTotal: totalReceivable,
    manualAssetTotal,
    jarsTotal,
    networth,
    totalAssets,
  } = assetsSummary;
  // Той самий предикат, що в `sumManualAssetsUAH`: негривневий актив без
  // курсу в капітал не йде, і картка капіталу мусить назвати його вголос.
  const nonUahManualAssetCount = countExcludedManualAssets(
    manualAssets.map(toDomainAsset),
  );
  const monoDebtAccounts = filterVisibleAccounts(
    monoAccounts,
    hiddenAccounts,
  ).filter(
    // Борг валютного рахунку без курсу в пасиви не входить, тож і рядка немає.
    (a) =>
      isMonoDebt(a) && monoMinorToUahMinor(0, a.currencyCode, fxRates) !== null,
  );

  const [todayStart] = useState<Date>(startOfToday);

  const { urgentLiability, subsMonthly } = useMemo(
    () =>
      computeFinykSchedule({
        subscriptions,
        manualDebts,
        receivables,
        // Ручні записи теж: підписку й борг можна привʼязати до них, і
        // картки нижче вже рахують з цього ж набору.
        transactions: linkableTransactions,
        todayStart,
      }),
    [subscriptions, manualDebts, receivables, linkableTransactions, todayStart],
  );

  // Єдиний вхід у кожну форму — quick-action-ряд угорі сторінки. Раніше
  // ті самі кнопки дублювались усередині розгорнутих секцій і кожна з них
  // скидала стан редагування сама; після зняття дублів (звіт власника
  // 2026-09-03) скидання живе тут, інакше «+ Актив» після редагування
  // відкривав би форму з чужими значеннями.
  const openSubscriptionForm = () => {
    setOpen((v) => ({ ...v, subscriptions: true }));
    setShowSubForm(true);
  };
  const openAssetForm = () => {
    setOpen((v) => ({ ...v, assets: true }));
    setEditingAssetId(null);
    setNewAsset({ name: "", amount: "", currency: "UAH", emoji: "" });
    setShowAssetForm(true);
  };
  // «Мені винні» - тип нового активу, а не окремий вхід (redesign v3.2):
  // сутності різні й поля різні, тож перемикач міняє форму, а назву й суму
  // несе з собою.
  const switchAssetKind = (kind: AssetKind) => {
    if (kind === "receivable") {
      setEditingRecvId(null);
      setNewRecv({
        name: newAsset.name,
        emoji: "",
        amount: newAsset.amount,
        note: "",
        dueDate: "",
      });
      setShowAssetForm(false);
      setShowRecvForm(true);
    } else {
      setEditingAssetId(null);
      setNewAsset({
        name: newRecv.name,
        amount: newRecv.amount,
        currency: "UAH",
        emoji: "",
      });
      setShowRecvForm(false);
      setShowAssetForm(true);
    }
  };
  const clearRateFocus = useCallback(() => setRateFocusAssetId(null), []);
  const openFxRateEditor = () => {
    const target = manualAssets
      .filter((a) => a["status"] !== "closed")
      .find((a) => countExcludedManualAssets([toDomainAsset(a)]) > 0);
    if (!target) return;
    setOpen((v) => ({ ...v, assets: true }));
    setRateFocusAssetId(target.id);
  };
  const openRecvForm = () => {
    setEditingRecvId(null);
    setNewRecv({ name: "", emoji: "", amount: "", note: "", dueDate: "" });
    setShowRecvForm(true);
  };
  const openDebtForm = () => {
    setOpen((v) => ({ ...v, liabilities: true }));
    setEditingDebtId(null);
    setNewDebt({
      name: "",
      emoji: "",
      totalAmount: "",
      dueDate: "",
      autoLinkKeyword: "",
    });
    setShowDebtForm(true);
  };

  useEffect(() => {
    if (!showAssetForm || !open.assets) return;
    const frame = requestAnimationFrame(() => {
      assetFormRef.current?.scrollIntoView({
        behavior: motionScrollBehavior(),
        block: "start",
      });
      try {
        assetNameInputRef.current?.focus({ preventScroll: true });
      } catch {
        assetNameInputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [showAssetForm, open.assets]);

  useEffect(() => {
    if (!showDebtForm || !open.liabilities) return;
    const frame = requestAnimationFrame(() => {
      debtFormRef.current?.scrollIntoView({
        behavior: motionScrollBehavior(),
        block: "start",
      });
      try {
        debtNameInputRef.current?.focus({ preventScroll: true });
      } catch {
        debtNameInputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [showDebtForm, open.liabilities]);

  return {
    // Raw data from props
    accounts,
    cashOnHand: storage.cashOnHand ?? null,
    cashBalanceMinor,
    createCashOnHand: storage.createCashOnHand,
    setCashActualAmount: storage.setCashActualAmount,
    cashFlowOptions: storage.cashFlowOptions,
    cashDepositTxIds: storage.cashDepositTxIds,
    toggleCashIgnoreDeposit: storage.toggleCashIgnoreDeposit,
    setCashFlowOption: storage.setCashFlowOption,
    addManualExpense: storage.addManualExpense,
    removeManualExpense: storage.removeManualExpense,
    jars: jars ?? [],
    jarsTotal,
    transactions: linkableTransactions,
    loadingTx: Boolean(loadingTx),
    transactionsError: error,
    refetchTransactions,
    showBalance,

    // Storage-derived
    hiddenAccounts,
    toggleHideAccount,
    manualAssets,
    setManualAssets,
    manualDebts,
    setManualDebts,
    receivables,
    setReceivables,
    setLinkedTxRole,
    subscriptions,
    setSubscriptions,
    updateSubscription,
    addSubscriptionFromRecurring,
    dismissedRecurring,
    dismissRecurring,
    excludedTxIds,
    monoDebtLinkedTxIds,
    toggleMonoDebtTx,
    customCategories,

    // Computed totals
    monoTotal,
    monoTotalDebt,
    monoDebtAccounts,
    totalDebt,
    totalReceivable,
    manualAssetTotal,
    networth,
    nonUahManualAssetCount,
    totalAssets,
    todayStart,
    urgentLiability,
    subsMonthly,

    // Section toggle state
    open,
    setOpen,

    // Form visibility
    showAssetForm,
    setShowAssetForm,
    showDebtForm,
    setShowDebtForm,
    showRecvForm,
    setShowRecvForm,
    showSubForm,
    setShowSubForm,
    editingAssetId,
    setEditingAssetId,
    editingDebtId,
    setEditingDebtId,
    editingRecvId,
    setEditingRecvId,

    // Form data
    newAsset,
    setNewAsset,
    newDebt,
    setNewDebt,
    newRecv,
    setNewRecv,
    newSub,
    setNewSub,

    // Refs
    assetFormRef,
    assetNameInputRef,
    debtFormRef,
    debtNameInputRef,

    // Transaction picker
    txPicker,
    setTxPicker,

    rateFocusAssetId,
    clearRateFocus,
    openFxRateEditor,
    fxRates,

    // Quick-action openers
    openSubscriptionForm,
    openAssetForm,
    switchAssetKind,
    openRecvForm,
    openDebtForm,
  };
}
