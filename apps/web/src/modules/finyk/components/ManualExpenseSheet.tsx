/**
 * Last validated: 2026-09-24
 * Status: Active
 *
 * Manual expense add/edit sheet. Orchestrates form state and delegates
 * the visible blocks to sibling sections so this file stays under Hard
 * Rule #18 (`max-lines: 600`): `ManualExpenseKindTabs`,
 * `ManualExpenseAmountSection`, `ManualExpenseDescriptionSection`,
 * `ManualExpenseDateSection`, `ManualExpenseCategorySection`,
 * `ManualExpenseMoreFields` (теги й рахунок під «Більше», Ф-1 а) and
 * `ManualExpenseFooter`. Category slug system lives in
 * `./manualExpenseCategories`; pure helpers in `./manualExpenseForm`.
 *
 * **Три блоки про ЗБЕРЕЖЕНИЙ запис, не про чернетку.** Позиції чека
 * (`ReceiptItemsSection`), місток до пасиву (`DebtTxLinkSection`) і чек
 * Сільпо (`SilpoReceiptSection`) читають те, що лежить у сховищі, і
 * рендеряться лише в режимі редагування. Показувати їх поруч із
 * недописаною правкою було б брехнею, а місток ще й записав би в пасив
 * суму, якої в сховищі ще немає. Рішення «чи показувати місток і в якій
 * ролі» — чиста `decideManualDebtLink` у `./manualDebtLink`.
 */
import { useState, useId, useMemo, useEffect, useRef } from "react";
import { useApiForm } from "@shared/forms";
import { Sheet } from "@shared/components/ui/Sheet";
import { toKyivISODate } from "@sergeant/shared";
import { hapticSuccess } from "@shared/lib/adapters/haptic";
import {
  classifyDateBound,
  DATE_WARN_MESSAGE,
} from "@shared/lib/time/dateBounds";
import {
  type FrequentCategory,
  type FrequentMerchant,
} from "@sergeant/finyk-domain/domain/personalization";
import {
  resolveManualExpenseKind,
  type ManualExpenseKind,
} from "@sergeant/finyk-domain/domain/transactions";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import type {
  Debt,
  SetLinkedTxRole,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { TxSplit, TxSplitsMap } from "@sergeant/finyk-domain/domain/types";
import {
  buildCategoryView,
  editFormValues,
  emptyExpenseValues,
  initNewEntry,
  manualSheetTitle,
  resolveSavedCategory,
} from "./manualExpenseSheetHelpers";
import {
  buildAmountSuggestions,
  expenseAmountHryvnia,
  expenseFormSchema,
  getFrequentCategorySlugs,
  sortCategoriesByFrequency,
  toExpenseInstant,
  type ExpenseFormValues,
} from "./manualExpenseForm";
import { SilpoReceiptSection } from "./SilpoReceiptSection";
import { ManualExpenseAmountSection } from "./ManualExpenseAmountSection";
import { ManualExpenseDescriptionSection } from "./ManualExpenseDescriptionSection";
import { ManualExpenseCategorySection } from "./ManualExpenseCategorySection";
import { ReceiptItemsSection } from "./ReceiptItemsSection";
import { useManualCategoryHydration } from "./useManualCategoryHydration";
import { ManualExpenseKindTabs } from "./ManualExpenseKindTabs";
import { ManualExpenseDateSection } from "./ManualExpenseDateSection";
import { ManualExpenseFooter } from "./ManualExpenseFooter";
import { ManualExpenseRestoredNotice } from "./ManualExpenseRestoredNotice";
import { ManualExpenseMoreFields } from "./ManualExpenseMoreSection";
import { type ManualAccount } from "./ManualExpenseAccountSection";
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import { DebtTxLinkSection } from "./DebtTxLinkSection";
import { addTxTag, type TagSummary } from "@sergeant/finyk-domain/domain/tags";
import { decideManualDebtLink } from "./manualDebtLink";
import { useManualCustomCategories } from "./useManualCustomCategories";
import { useManualExpenseLockDraft } from "./useManualExpenseLockDraft";
import {
  clearManualExpenseSessionDraft,
  useManualExpenseSessionDraft,
} from "./useManualExpenseSessionDraft";
import {
  manualExpenseOpenKey,
  onlyFrequentCategoriesChanged,
} from "./manualExpenseOpenKey";

// Re-exported for backward-compat with existing importers / tests.
export {
  CATEGORY_DISPLAY,
  upgradeCategory,
  type CategorySlug,
} from "./manualExpenseCategories";

interface ManualExpenseSheetProps {
  open: boolean;
  onClose: () => void;
  /**
   * Зберігати недописану витрату під замком застосунку й відновлювати її після
   * розблокування (sec-13). Вмикає хост, що сам відкриває аркуш на маунті.
   */
  keepDraftUnderLock?: boolean;
  /**
   * Сховище Фініка ще прогрівається (холодний старт): збереження заблоковане
   * зі спінером, поки кеш не готовий (аудит 2026-10-01, data-13).
   */
  storageLoading?: boolean;
  onSave?: (expense: {
    id?: string;
    description: string;
    amount: number;
    category: string;
    date: string;
    kind: ManualExpenseKind;
    /** Рахунок запису; ключ присутній, лише коли форма показує поле. */
    account?: ManualAccount;
    /** Теги нового запису; лише у створенні (в редагуванні йдуть через `onTagsChange`). */
    tags?: readonly string[];
  }) => void;
  /**
   * Delete the expense currently being edited. Only wired in edit mode
   * (`initialExpense.id` present) — the desktop path has no swipe gesture,
   * so the in-sheet "Видалити" action is the only way to remove a manual
   * expense without a touch device.
   */
  onDelete?: (id: string) => void;
  initialExpense?: {
    id?: string;
    description?: string;
    amount?: number;
    category?: string;
    date?: string;
    kind?: string;
    /** Legacy alias — see `resolveManualExpenseKind` in finyk-domain. */
    type?: string;
    account?: "cash";
  } | null;
  frequentCategories?: FrequentCategory[];
  frequentMerchants?: FrequentMerchant[];
  initialCategory?: string | null;
  initialDescription?: string | null;
  /**
   * Привʼязана сума в гривнях для нового (не edit-mode) запису — напр.
   * «Створити витрату» з чека Сільпо без транзакції. Ігнорується в
   * edit-mode (`initialExpense.amount` лишається джерелом правди для
   * редагування). Число, не рядок: викликач знає суму з БД/API, а не з
   * форми.
   */
  initialAmount?: number | null;
  /** Дата ("YYYY-MM-DD") для того самого prefill-сценарію, що й
   * `initialAmount`. */
  initialDate?: string | null;
  /**
   * Категорії, які користувач завів сам. Вбудований набір
   * (`CATEGORY_SLUGS`) про них не знає, тож без цього пропа щойно
   * створена категорія просто не зʼявлялась у пікері — спіймано
   * бета-тестером 2026-08-10.
   *
   * Витрати й надходження мають окремі каталоги: `kind: "income"`
   * потрапляє лише до надходжень, а відсутній `kind` лишається legacy-
   * сумісною витратною категорією.
   */
  customCategories?: readonly CustomCategoryInput[];
  /** Device-local чек, привʼязаний до цієї ручної витрати (спека §
   * Розгортка) — `null`/`undefined`, коли пристрій про чек не знає, або
   * коли аркуш відкрито для НОВОГО запису (нова витрата не може мати
   * чек). Джерело: `useFinykReceiptLinks`. */
  receiptId?: number | null | undefined;
  /**
   * Спліти всіх операцій — потрібні лише секції чека Сільпо: вона
   * пропонує розбивку і має попередити, що підтвердження замінить уже
   * наявну ручну.
   */
  txSplits?: TxSplitsMap | undefined;
  /** Теги збереженого запису (Р6.2); у створенні поле є, коли передано `knownTags`. */
  tags?: readonly string[] | undefined;
  knownTags?: readonly TagSummary[] | undefined;
  onTagsChange?: ((tags: readonly string[]) => void) | undefined;
  /** Той самий сетер, що й у деталях банківської операції. Без нього
   * секція чека не рендериться. */
  onSplitChange?: ((id: string, splits: TxSplit[] | null) => void) | undefined;
  /**
   * Пасиви й сетер ролі привʼязки — для містка «запис із категорією Борг →
   * пасив» (див. {@link DebtTxLinkSection}). Опційні: поверхня, яка лише
   * СТВОРЮЄ запис (`SilpoUnmatchedReceipts`), місток показати не може —
   * привʼязувати ще нема чого, — тож і пропи їй не потрібні.
   */
  manualDebts?: readonly Debt[] | undefined;
  setManualDebts?: ((updater: (debts: Debt[]) => Debt[]) => void) | undefined;
  setLinkedTxRole?: SetLinkedTxRole | undefined;
  /**
   * «Готівка на руках» (Р3). Без `onCreateCashOnHand` поля рахунку немає:
   * поверхні, що лише створюють запис із чека, його не показують.
   */
  cashOnHandExists?: boolean | undefined;
  /** Мить створення рахунку готівки, мс: від неї рахується баланс. */
  cashOnHandCreatedAt?: number | undefined;
  /** Останній обраний рахунок для нового запису (Р3.2). */
  defaultAccount?: ManualAccount | undefined;
  onCreateCashOnHand?: ((amountMinor: number) => void) | undefined;
}

export function ManualExpenseSheet({
  open,
  onClose,
  keepDraftUnderLock = false,
  storageLoading = false,
  onSave,
  onDelete,
  initialExpense,
  frequentCategories = [],
  frequentMerchants = [],
  initialCategory,
  initialDescription,
  initialAmount,
  initialDate,
  customCategories = [],
  receiptId = null,
  txSplits,
  onSplitChange,
  tags,
  knownTags,
  onTagsChange,
  manualDebts,
  setManualDebts,
  setLinkedTxRole,
  cashOnHandExists = false,
  cashOnHandCreatedAt,
  defaultAccount = null,
  onCreateCashOnHand,
}: ManualExpenseSheetProps) {
  const formId = useId();
  const descId = `${formId}-desc`;
  const amountId = `${formId}-amount`;
  const dateId = `${formId}-date`;
  const catLabelId = `${formId}-cat-label`;
  const isEditing = !!initialExpense?.id;
  /** Id збереженого запису — він же transactionId для звʼязки з чеком. */
  const expenseId = initialExpense?.id ? String(initialExpense.id) : null;
  const [kind, setKind] = useState<ManualExpenseKind>("expense");
  const [account, setAccount] = useState<ManualAccount>(null);

  // Власні категорії — лише витратні (див. проп). Тримаємо їх окремим
  // мемо, щоб `customIds` був стабільним для нормалізації нижче.
  const {
    customExpenseCategories,
    customIds,
    customIncomeCategories,
    customIncomeIds,
  } = useManualCustomCategories(customCategories);

  // UX-15 batch entry. `keepOpenRef` is read inside `onSubmit` to decide
  // whether to close or reset-and-stay. `batchFocusRef` lets the amount
  // field register a focus callback so the next item starts amount-first.
  const keepOpenRef = useRef(false);
  const batchFocusRef = useRef<(() => void) | null>(null);
  // Пакетний ввід: після «Зберегти й додати ще» не перескидаємо форму, коли
  // лише доїхали часті категорії (інакше дата й категорія вертались у дефолт).
  const batchSessionRef = useRef(false);
  const closedResetRef = useRef(false);
  // Набраний, але не доданий текст тегу (див. `TxTagsField`) і ключ, що
  // перемонтовує поле тегів, щоб очистити його чернетку.
  const [pendingTag, setPendingTag] = useState("");
  const [tagFieldKey, setTagFieldKey] = useState(0);
  // Категорія й дата, від яких рахується «брудність» форми для чернетки.
  const [baseline, setBaseline] = useState<{
    category: string;
    date: string;
  } | null>(null);
  // Чернетку відновлено з памʼяті сесії: який тип запису показати в рядку.
  const [restoredKind, setRestoredKind] = useState<ManualExpenseKind | null>(
    null,
  );

  const resetTagField = () => {
    setDraftTags([]);
    setPendingTag("");
    setTagFieldKey((k) => k + 1);
  };

  const { register, submit, reset, setValue, watch, formState, isSubmitting } =
    useApiForm<ExpenseFormValues, void>({
      schema: expenseFormSchema,
      defaultValues: emptyExpenseValues(),
      onSubmit: async (values) => {
        hapticSuccess();
        // Набраний, але не доданий тег не губимо: додаємо його як тег.
        const withPendingTag = (base: readonly string[]) =>
          addTxTag(base, pendingTag, knownTags ?? []);
        const savedDraftTags = isEditing
          ? draftTags
          : withPendingTag(draftTags);
        if (isEditing && onTagsChange && pendingTag.trim() !== "") {
          const merged = withPendingTag(tags ?? []);
          if (merged.length !== (tags ?? []).length) onTagsChange(merged);
        }
        onSave?.({
          ...(initialExpense?.id ? { id: String(initialExpense.id) } : {}),
          description: values.description.trim(),
          // Локальний blob Фініка досі зберігає гривні (див.
          // domain-invariants.md § Money) — парсер лише гарантує, що сюди
          // не доїде `1e9`, `12.345` чи відʼємне.
          amount: expenseAmountHryvnia(values.amount),
          // Write path: always emit slug (Era 3).
          category: resolveSavedCategory(
            kind,
            values.category,
            customIds,
            customIncomeIds,
          ),
          // Редагування без зміни дня лишає записану мить: інакше кожне
          // виправлення суми переставляло б час запису на час правки.
          date:
            initialExpense?.date &&
            toKyivISODate(initialExpense.date) === values.date
              ? initialExpense.date
              : toExpenseInstant(values.date || toKyivISODate()),
          kind,
          ...(onCreateCashOnHand !== undefined ? { account } : {}),
          ...(!isEditing && savedDraftTags.length > 0
            ? { tags: savedDraftTags }
            : {}),
        });
        resetTagField();

        // UX-15: "Додати ще" keeps the sheet open for rapid batch entry.
        // We reset only the per-item fields (description + amount) and keep
        // category, date and kind so logging a run of same-category expenses
        // (e.g. a grocery haul split by item) is amount-only. `keepOpenRef`
        // is a ref, not state, so it never triggers a re-render mid-submit;
        // it's consumed then immediately cleared for the next submit.
        if (keepOpenRef.current) {
          keepOpenRef.current = false;
          batchSessionRef.current = true;
          clearManualExpenseSessionDraft();
          // Обрані категорія й дата лишаються «типовими» для пачки записів.
          setBaseline({ category: values.category, date: values.date });
          reset({
            ...emptyExpenseValues(),
            category: values.category,
            date: values.date,
          });
          setDescFocused(false);
          setAiAppliedCategory(null);
          return;
        }
        markSaved();
        onClose();
      },
    });

  const description = watch("description");
  const category = watch("category");
  const date = watch("date");
  const amount = watch("amount");
  const amountError = formState.errors.amount?.message;
  const categoryError = formState.errors.category?.message;
  const dateError = formState.errors.date?.message;
  const dateWarning = useMemo(
    () =>
      date && classifyDateBound(date) === "warn" ? DATE_WARN_MESSAGE : null,
    [date],
  );

  // 6.2 hero preview — show big display-hero typography above the input
  // once a value is set. Input stays editable below. Parsed defensively
  // because react-hook-form stores `amount` as string while the schema
  // validates it as a non-empty numeric string.
  const amountNumeric = useMemo(
    () => (amount ? expenseAmountHryvnia(amount) : 0),
    [amount],
  );
  const amountHeroVisible = amountNumeric > 0;

  // 6.3 inline AI suggestion — surfaces the silent merchant-driven
  // category auto-application as a dismissible badge. Set when a
  // merchant chip with `suggestedManualCategory` is clicked; cleared on
  // dismiss OR when the user picks a different category manually OR on
  // form reset.
  const [aiAppliedCategory, setAiAppliedCategory] = useState<string | null>(
    null,
  );

  // UI-only toggle, який скидається в reset-ефекті нижче. Оголошений тут
  // (перед ефектом), щоб його сеттер був доступний у момент виклику.
  const [descFocused, setDescFocused] = useState(false);

  const openInitKey = manualExpenseOpenKey(
    open,
    [
      initialExpense?.id ?? "new",
      initialCategory,
      initialDescription,
      initialAmount,
      initialDate,
    ],
    frequentCategories.map((c) => c.id).join(","),
  );
  const [prevOpenInitKey, setPrevOpenInitKey] = useState("");
  const [draftTags, setDraftTags] = useState<readonly string[]>([]);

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

    void Promise.resolve().then(() => {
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
          initialCategory,
          initialDescription,
          initialAmount,
          initialDate,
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
        reset(init.values);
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
  ]);

  const { markSaved } = useManualExpenseSessionDraft(open, isEditing, {
    description,
    amount,
    category,
    date,
    kind,
    account,
    draftTags,
    pendingTag,
    knownTags,
    baseline,
  });

  useManualExpenseLockDraft(keepDraftUnderLock, open, isEditing, {
    values: {
      description,
      amount,
      category,
      date,
      kind,
      account,
      tags: draftTags,
    },
    restore: { reset, setKind, setAccount, setDraftTags },
  });

  const sortedCategories = useMemo(
    () => sortCategoriesByFrequency(frequentCategories),
    [frequentCategories],
  );
  const frequentCategoryIds = useMemo(
    () => getFrequentCategorySlugs(frequentCategories).slice(0, 5),
    [frequentCategories],
  );

  // Довантаження власних категорій ПІСЛЯ відкриття аркуша.
  //
  // Слоти сховища віддають синхронний LS як фолбек першого пейнту, а
  // значення з SQLite приходить, «once it warms» (`useStorage.ts`). Аркуш,
  // відкритий у цьому вікні, бачить порожні custom-id набори, і категорія
  // редагованого запису вже нормалізувалась у дефолт свого типу. Гвардія
  // `openInitKey` ефекту ініціалізації правильно не дає йому
  // перезапуститись — він скинув би чернетку, — тож без окремої звірки
  // збереження записало б «Інше» замість власної категорії. Рівно та
  // мовчазна підміна, проти якої цей аркуш і правили. Знайдено ревʼю #781.
  //
  // Звірка спрацьовує РІВНО ОДИН РАЗ на відкриття. Це не оптимізація, а
  // єдина працездатна семантика: `dirtyFields` тут не помічник, бо RHF
  // рахує dirty відносно `defaultValues`, а там уже лежить `other` —
  // вибір «Інше» руками не відрізняється від нашої ж нормалізації. Ефект
  // без лічильника через це бився б із користувачем: кожен вибір «Інше»
  // після гідратації одразу перекидало б назад на власну категорію.
  //
  // Лишається один неоднозначний випадок: людина свідомо обрала «Інше» до
  // того, як категорії доїхали. Її вибір один раз перекине на збережену
  // категорію. Це видима зміна, яку видно й можна повторити, — на відміну
  // від альтернативи, де ми тихо перезаписуємо реальні дані на «Інше».
  const rawInitialCategory = initialExpense?.category ?? initialCategory;
  const initialRecordIsIncome = initialExpense
    ? resolveManualExpenseKind(initialExpense) === "income"
    : false;
  useManualCategoryHydration({
    open,
    openInitKey,
    rawInitialCategory,
    initialRecordIsIncome,
    customExpenseIds: customIds,
    customIncomeIds,
    category,
    restoreCategory: (categoryId) =>
      setValue("category", categoryId, { shouldDirty: false }),
  });

  const isIncome = kind === "income";

  const { categoryDisplay, categorySlug, categorySlugs } = buildCategoryView({
    isIncome,
    category,
    sortedCategories,
    customExpenseCategories,
    customIncomeCategories,
    customIds,
    customIncomeIds,
  });

  // Merchant-driven quick amounts / description hints are expense-only —
  // they come from banking-merchant history and have no income analogue.
  const amountSuggestions = useMemo(
    () => (isIncome ? [] : buildAmountSuggestions(frequentMerchants)),
    [isIncome, frequentMerchants],
  );

  // Список мерчант-пропозицій, що рендериться інлайн під полем «Назва»
  // замість окремої секції «Нещодавнє». Ховаємо мерчанта, якого вже
  // введено як опис. Видимість регулюється через `showMerchantHints`
  // нижче — показуємо лише поки поле порожнє або у фокусі, щоб не
  // перевантажувати аркуш, коли користувач уже обрав назву.
  const merchantSuggestions = useMemo(() => {
    if (isIncome || !frequentMerchants.length) return [];
    const currentKey = (description || "").trim().toLocaleLowerCase("uk-UA");
    return frequentMerchants
      .filter((m) => m.name && m.name.toLocaleLowerCase("uk-UA") !== currentKey)
      .slice(0, 5);
  }, [isIncome, frequentMerchants, description]);
  const showMerchantHints =
    merchantSuggestions.length > 0 &&
    (descFocused || description.trim() === "");

  if (!open) return null;

  // Sheet рендерить footer окремо від body, тож submit-кнопка не сидить в
  // <form>. `useApiForm.submit` приймає опціональний event і все одно
  // проходить zod-валідацію + isSubmitting флаг.
  const handleSubmit = () => {
    void submit();
  };

  // UX-15: submit but keep the sheet open for the next item. Sets the ref
  // that `onSubmit` reads AFTER zod validation passes — so an invalid form
  // still surfaces errors and does NOT reset/stay in a misleading state.
  const handleSubmitKeepOpen = () => {
    keepOpenRef.current = true;
    // `onSubmit` споживає прапорець лише на валідній формі. Невдала валідація
    // лишала його `true`, і наступне звичайне «Додати» очищало аркуш замість
    // закриття. `finally` знімає його за будь-якого результату (раніше
    // перевірка читала `formState.errors` із замикання попереднього рендера).
    void submit().finally(() => {
      // Прапорець уже знятий — отже, `onSubmit` відпрацював (запис збережено).
      const saved = !keepOpenRef.current;
      keepOpenRef.current = false;
      // Фокус — після сабміту: поки він іде, поле `disabled` і фокус не прийме.
      if (saved) batchFocusRef.current?.();
    });
  };

  // «Очистити» в рядку відновленої чернетки: порожня форма додавання.
  const handleClearRestored = () => {
    clearManualExpenseSessionDraft();
    setRestoredKind(null);
    setKind("expense");
    setAccount(cashOnHandExists ? defaultAccount : null);
    resetTagField();
    setAiAppliedCategory(null);
    const empty = emptyExpenseValues();
    setBaseline(empty);
    reset(empty);
    batchFocusRef.current?.();
  };

  // A kind change invalidates the old taxonomy category. The required empty
  // value makes the user explicitly choose from the new taxonomy before save;
  // the error shows on the save attempt, not on the switch itself.
  const handleKindChange = (nextKind: ManualExpenseKind) => {
    if (nextKind === kind) return;
    setKind(nextKind);
    // Валідуємо лише після спроби зберегти: інакше саме перемикання
    // «Витрата / Надходження» фарбувало поле червоним «Обери категорію»
    // ще до будь-якої дії людини (зйомка 2026-11-18).
    setValue("category", "", {
      shouldDirty: true,
      shouldValidate: formState.isSubmitted,
    });
    setAiAppliedCategory(null);
  };

  // Місток «запис із категорією Борг → пасив» (§ 4a канону Фініка).
  // Рішення чисте й живе в `./manualDebtLink` — там же пояснено, чому
  // воно читає ЗБЕРЕЖЕНИЙ запис, а не поля форми.
  const savedDebtLink = decideManualDebtLink(
    initialExpense,
    expenseId ? txSplits?.[expenseId] : null,
  );

  // Видалення звʼязуємо з id ТУТ, а не у футері: рішення «що саме
  // видаляти» і «чи закривати аркуш» належить аркушу. `null` — коли
  // видаляти нічого (створення) або викликач не дав обробника.
  const handleDelete =
    isEditing && onDelete && initialExpense?.id
      ? () => {
          onDelete(String(initialExpense.id));
          onClose();
        }
      : null;

  const sheetTitle = manualSheetTitle(isEditing, isIncome);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={sheetTitle}
      panelClassName="finyk-sheet"
      bodyClassName="space-y-4"
      footer={
        <ManualExpenseFooter
          isEditing={isEditing}
          isSubmitting={isSubmitting}
          storageLoading={storageLoading}
          createLabel={sheetTitle}
          onCancel={onClose}
          onSubmit={handleSubmit}
          onSubmitKeepOpen={handleSubmitKeepOpen}
          onDelete={handleDelete}
        />
      }
    >
      <div className="space-y-3">
        {restoredKind !== null && !isEditing ? (
          <ManualExpenseRestoredNotice
            kind={restoredKind}
            disabled={isSubmitting}
            onClear={handleClearRestored}
          />
        ) : null}
        <ManualExpenseKindTabs
          isIncome={isIncome}
          isSubmitting={isSubmitting}
          onKindChange={handleKindChange}
        />

        {/* Ф-1 (а), OD-26 (2026-11-18): сума, категорія, назва, дата;
            теги й рахунок під «Більше». Сума — єдине обовʼязкове поле, тож
            стоїть першою (S15), категорія одразу під нею, над згином. */}
        <ManualExpenseAmountSection
          amountId={amountId}
          amountSuggestions={amountSuggestions}
          amountError={amountError}
          amountHeroVisible={amountHeroVisible}
          amountNumeric={amountNumeric}
          isSubmitting={isSubmitting}
          register={register}
          setValue={setValue}
          focusRef={batchFocusRef}
          autoFocusOnOpen={!isEditing}
          onEnterSubmit={handleSubmit}
        />

        <ManualExpenseCategorySection
          catLabelId={catLabelId}
          categoryDisplay={categoryDisplay}
          aiAppliedCategory={aiAppliedCategory}
          categoryError={categoryError}
          categorySlug={categorySlug}
          categorySlugs={categorySlugs}
          frequentCategoryIds={isIncome ? [] : frequentCategoryIds}
          register={register}
          setValue={setValue}
          setAiAppliedCategory={setAiAppliedCategory}
        />

        <ManualExpenseDescriptionSection
          formId={formId}
          descId={descId}
          isSubmitting={isSubmitting}
          showMerchantHints={showMerchantHints}
          merchantSuggestions={merchantSuggestions}
          setDescFocused={setDescFocused}
          setAiAppliedCategory={setAiAppliedCategory}
          register={register}
          setValue={setValue}
          descriptionLength={description.length}
        />

        <ManualExpenseDateSection
          dateId={dateId}
          date={date}
          dateError={dateError}
          dateWarning={dateWarning}
          isSubmitting={isSubmitting}
          onDateChange={(iso) =>
            setValue("date", iso, { shouldDirty: true, shouldValidate: false })
          }
          register={register}
          after={
            <ManualExpenseMoreFields
              isEditing={isEditing}
              tags={tags}
              onTagsChange={onTagsChange}
              draftTags={draftTags}
              onDraftTagsChange={setDraftTags}
              knownTags={knownTags}
              onCreateCash={onCreateCashOnHand}
              account={account}
              onAccountChange={setAccount}
              cashExists={cashOnHandExists}
              cashCreatedAt={cashOnHandCreatedAt}
              defaultAccount={defaultAccount}
              date={kind === "income" ? undefined : date}
              isSubmitting={isSubmitting}
              onPendingTagTextChange={setPendingTag}
              tagFieldKey={tagFieldKey}
            />
          }
        />

        {isEditing && receiptId != null && (
          <ReceiptItemsSection receiptId={receiptId} />
        )}

        {expenseId &&
          savedDebtLink &&
          manualDebts &&
          setManualDebts &&
          setLinkedTxRole && (
            <DebtTxLinkSection
              txId={manualLinkKey(expenseId)}
              txAmountKop={Math.round(
                Math.abs(initialExpense?.amount ?? 0) * 100,
              )}
              txDateIso={initialExpense?.date ?? ""}
              manualDebts={manualDebts}
              setManualDebts={setManualDebts}
              setLinkedTxRole={setLinkedTxRole}
              txRole={savedDebtLink.txRole}
              splitAmountUAH={savedDebtLink.splitAmountUAH}
            />
          )}

        {/* Чек Сільпо для РУЧНОЇ витрати. Та сама секція, що в деталях
            банківської операції: витрати, залиті скріном банкінгу, живуть
            у `finyk_manual_expenses`, і для людини вони така сама покупка
            в Сільпо — без цього блоку чек привʼязувався б, але ніде не
            показувався (репорт founder-а 2026-08-25).

            Сума й опис беруться з ЗБЕРЕЖЕНОГО запису, не з полів форми:
            чек звірявся саме з тим, що лежить у сховищі, і показувати
            його поруч із недописаною правкою було б брехнею. */}
        {isEditing && expenseId && onSplitChange && (
          <SilpoReceiptSection
            transactionId={expenseId}
            transactionDescription={initialExpense?.description}
            transactionAmountKop={Math.round(
              Math.abs(initialExpense?.amount ?? 0) * 100,
            )}
            transactionDateIso={initialExpense?.date ?? ""}
            onSplitChange={onSplitChange}
            customCategories={customCategories}
            existingSplitsCount={(txSplits?.[expenseId] ?? []).length}
          />
        )}
      </div>
    </Sheet>
  );
}
