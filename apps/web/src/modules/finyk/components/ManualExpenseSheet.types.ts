/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Пропи `ManualExpenseSheet`.
 */
import type {
  FrequentCategory,
  FrequentMerchant,
} from "@sergeant/finyk-domain/domain/personalization";
import type { ManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import type { ManualExpenseFx } from "@sergeant/finyk-domain/domain/manualExpenseFx";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import type {
  Debt,
  SetLinkedTxRole,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { TxSplit, TxSplitsMap } from "@sergeant/finyk-domain/domain/types";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import type { TagSummary } from "@sergeant/finyk-domain/domain/tags";

export interface ManualExpenseSheetProps {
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
    /** Валюта запису, `null` для гривні; `amount` завжди в гривнях. */
    fx: ManualExpenseFx | null;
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
    fx?: ManualExpenseFx;
  } | null;
  frequentCategories?: FrequentCategory[];
  frequentMerchants?: FrequentMerchant[];
  initialCategory?: string | null;
  initialDescription?: string | null;
  /** Prefill «Дублювати»: тип, рахунок і теги оригіналу (лише створення). */
  initialKind?: ManualExpenseKind | null | undefined;
  initialAccount?: ManualAccount | undefined;
  initialTags?: readonly string[] | null | undefined;
  /** «Дублювати» запис, що редагується: показується лише в редагуванні. */
  onDuplicate?: (() => void) | undefined;
  /**
   * Привʼязана сума в гривнях для нового (не edit-mode) запису — напр.
   * «Створити витрату» з чека Сільпо без транзакції. Ігнорується в
   * edit-mode (`initialExpense.amount` лишається джерелом правди для
   * редагування). Число, не рядок: викликач знає суму з БД/API, а не з
   * форми.
   */
  initialAmount?: number | null | undefined;
  /** Валюта `initialAmount`; без неї гривня. */
  initialCurrency?: string | undefined;
  /** Дата ("YYYY-MM-DD") для того самого prefill-сценарію, що й
   * `initialAmount`. */
  initialDate?: string | null | undefined;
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
   * пасив» (див. `DebtTxLinkSection`). Опційні: поверхня, яка лише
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
