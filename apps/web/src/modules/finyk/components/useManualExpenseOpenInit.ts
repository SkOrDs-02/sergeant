/**
 * Last validated: 2026-12-21
 * Status: Active
 *
 * Ініціалізація форми `ManualExpenseSheet` при відкритті (і скид при закритті),
 * винесена з аркуша заради Hard Rule #18 (`max-lines: 600`). Перше відкриття нового
 * запису зберігає ввід, зроблений до завершення ініціалізації. При заміні
 * запису чи закритті поля скидаються, щоб не змішати різні операції.
 */
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { UseFormReset } from "react-hook-form";
import type { FrequentCategory } from "@sergeant/finyk-domain/domain/personalization";
import {
  resolveManualExpenseKind,
  type ManualExpenseKind,
} from "@sergeant/finyk-domain/domain/transactions";
import {
  editFormValues,
  emptyExpenseValues,
  initNewEntry,
  lockDraftIsPending,
} from "./manualExpenseSheetHelpers";
import { onlyFrequentCategoriesChanged } from "./manualExpenseOpenKey";
import type { ExpenseFormValues } from "./manualExpenseForm";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import type { ManualExpenseDraftBaseline } from "./useManualExpenseSessionDraft";

interface Args {
  open: boolean;
  openInitKey: string;
  keepDraftUnderLock: boolean;
  initialExpense:
    | (Parameters<typeof editFormValues>[0] & {
        id?: string;
        account?: "cash";
      })
    | null
    | undefined;
  initialCategory: string | null | undefined;
  initialDescription: string | null | undefined;
  initialAmount: number | null | undefined;
  initialDate: string | null | undefined;
  initialCurrency: string | undefined;
  initialKind: ManualExpenseKind | null | undefined;
  initialAccount: ManualAccount | undefined;
  initialTags: readonly string[] | null | undefined;
  frequentCategories: readonly FrequentCategory[];
  customIds: ReadonlySet<string>;
  customIncomeIds: ReadonlySet<string>;
  cashOnHandExists: boolean;
  defaultAccount: ManualAccount;
  description: string;
  amount: string;
  reset: UseFormReset<ExpenseFormValues>;
  batchSessionRef: MutableRefObject<boolean>;
  setKind: Dispatch<SetStateAction<ManualExpenseKind>>;
  setAccount: Dispatch<SetStateAction<ManualAccount>>;
  setDraftTags: Dispatch<SetStateAction<readonly string[]>>;
  setRestoredKind: Dispatch<SetStateAction<ManualExpenseKind | null>>;
  setBaseline: Dispatch<SetStateAction<ManualExpenseDraftBaseline | null>>;
  setDescFocused: Dispatch<SetStateAction<boolean>>;
  setAiAppliedCategory: Dispatch<SetStateAction<string | null>>;
}

export function useManualExpenseOpenInit({
  open,
  openInitKey,
  keepDraftUnderLock,
  initialExpense,
  initialCategory,
  initialDescription,
  initialAmount,
  initialDate,
  initialCurrency,
  initialKind,
  initialAccount,
  initialTags,
  frequentCategories,
  customIds,
  customIncomeIds,
  cashOnHandExists,
  defaultAccount,
  description,
  amount,
  reset,
  batchSessionRef,
  setKind,
  setAccount,
  setDraftTags,
  setRestoredKind,
  setBaseline,
  setDescFocused,
  setAiAppliedCategory,
}: Args): void {
  const closedResetRef = useRef(false);
  const lockPendingRef = useRef(false);
  const pendingInitKeyRef = useRef<string | null>(null);
  const [prevOpenInitKey, setPrevOpenInitKey] = useState("");

  useEffect(() => {
    if (!open) {
      // Один скид на закриття: `reset()` перерендерює форму, а `frequentCategories`
      // за замовчуванням — новий `[]` щоразу, тож ефект без цього гейта крутився
      // б на закритому аркуші нескінченно.
      if (closedResetRef.current) return;
      closedResetRef.current = true;
      // Чистимо форму синхронно, ще до відкладеного скиду ключа нижче.
      //
      // Скид `prevOpenInitKey` навмисно лишається в мікротаску (синхронний
      // `setState` тут ловить `react-hooks/set-state-in-effect`), але саме
      // через цю відкладеність він міг не встигнути до наступного відкриття:
      // тоді `openInitKey === prevOpenInitKey`, ранній `return` нижче зʼїдав
      // `reset()`, і аркуш відкривався з недобитою чернеткою — поле суми
      // лишалося заповненим, а новий ввід дописувався в кінець («50000» +
      // «50000» = «5000050000», browser QA 2026-08-04, F-009). `reset()` —
      // метод react-hook-form, не React-стан, тож він тут дозволений і
      // прибирає чернетку незалежно від того, чи виграв мікротаск гонку.
      reset(emptyExpenseValues());
      batchSessionRef.current = false;
      lockPendingRef.current = false;
      pendingInitKeyRef.current = null;
      void Promise.resolve().then(() => {
        setPrevOpenInitKey("");
        // Той самий порожній масив, коли чернетки й так немає: новий `[]` щоразу
        // перерендерював закритий аркуш, а ефект (`frequentCategories = []` за
        // замовчуванням — нова ідентичність) знову скидав форму: нескінченний цикл.
        setDraftTags((prev) => (prev.length === 0 ? prev : []));
        setRestoredKind(null);
        setBaseline(null);
      });
      return;
    }
    closedResetRef.current = false;
    if (openInitKey === prevOpenInitKey) return;
    // Пізні часті категорії не скидають ні заповнену форму (і чернетку), ні
    // пакетний ввід «додати ще» (там обрані дата й категорія мають лишитись).
    const filled = description.trim() !== "" || amount !== "";
    if (
      (batchSessionRef.current || filled) &&
      onlyFrequentCategoriesChanged(prevOpenInitKey, openInitKey)
    ) {
      void Promise.resolve().then(() => setPrevOpenInitKey(openInitKey));
      return;
    }

    // Ефект перезапускається до мікротаска, а хук замку вже стер чернетку:
    // запамʼятовуємо побачене до закриття аркуша.
    if (lockDraftIsPending(keepDraftUnderLock)) lockPendingRef.current = true;
    const lockDraftPending = lockPendingRef.current;
    // Повторний прогін ефекту до мікротаска (ререндер) не плодить другу
    // ініціалізацію поверх відновлення з чернетки замку.
    if (lockDraftPending && pendingInitKeyRef.current === openInitKey) return;
    pendingInitKeyRef.current = openInitKey;
    void Promise.resolve().then(() => {
      pendingInitKeyRef.current = null;
      setPrevOpenInitKey(openInitKey);
      batchSessionRef.current = false;
      setRestoredKind(null);

      if (initialExpense?.id) {
        const initialKind = resolveManualExpenseKind(initialExpense);
        setKind(initialKind);
        setAccount(initialExpense.account === "cash" ? "cash" : null);
        reset(editFormValues(initialExpense, customIds, customIncomeIds));
      } else {
        const init = initNewEntry({
          lockDraftPending,
          initialCategory,
          initialDescription,
          initialAmount,
          initialDate,
          initialCurrency,
          initialKind,
          initialAccount,
          initialTags,
          customIncomeIds,
          frequentCategories,
          customIds,
          cashOnHandExists,
          defaultAccount,
        });
        setKind(init.kind);
        setAccount(init.account);
        if (init.tags) setDraftTags(init.tags);
        setRestoredKind(init.restoredKind);
        setBaseline(init.baseline);
        // Перший ввід може випередити цей мікротаск. Зберігаємо лише
        // змінені поля нового запису, не переносимо їх при зміні контексту.
        reset(init.values, { keepDirtyValues: prevOpenInitKey === "" });
      }
      setDescFocused(false);
      setAiAppliedCategory(null);
    });
  }, [
    open,
    openInitKey,
    prevOpenInitKey,
    initialExpense,
    initialCategory,
    initialDescription,
    initialAmount,
    initialDate,
    initialCurrency,
    initialKind,
    initialAccount,
    initialTags,
    frequentCategories,
    description,
    amount,
    // Гвардія `openInitKey === prevOpenInitKey` вище робить цю залежність
    // безкоштовною: зміна набору власних категорій перезапустить ефект,
    // він побачить незмінений ключ і вийде, не чіпаючи чернетку форми.
    customIds,
    customIncomeIds,
    reset,
    cashOnHandExists,
    defaultAccount,
    keepDraftUnderLock,
    batchSessionRef,
    setKind,
    setAccount,
    setDraftTags,
    setRestoredKind,
    setBaseline,
    setDescFocused,
    setAiAppliedCategory,
  ]);
}
