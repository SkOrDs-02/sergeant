/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті обчислення для {@link ManualExpenseSheet}, винесені, щоб аркуш лишався
 * під Hard Rule #18 (`max-lines: 600`). Без React.
 */
import { toKyivISODate } from "@sergeant/shared";
import {
  CANONICAL_TO_MANUAL_LABEL,
  type FrequentCategory,
} from "@sergeant/finyk-domain/domain/personalization";
import {
  resolveManualExpenseKind,
  type ManualExpenseKind,
} from "@sergeant/finyk-domain/domain/transactions";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import {
  CATEGORY_DISPLAY,
  CATEGORY_SLUGS,
  DEFAULT_CATEGORY,
  upgradeCategory,
  upgradeCategoryAllowingCustom,
  type CategoryDisplay,
} from "./manualExpenseCategories";
import {
  INCOME_CATEGORY_SLUGS,
  incomeCategoryDisplay,
  upgradeIncomeCategory,
} from "./manualIncomeCategories";
import { FORM_DRAFT_IDS, peekFormDraft } from "@shared/lib/storage/formDrafts";
import {
  readManualFx,
  type ManualExpenseFx,
} from "@sergeant/finyk-domain/domain/manualExpenseFx";
import {
  OWN_RATE,
  UAH_FIELDS,
  type ExpenseFormValues,
} from "./manualExpenseForm";
import type { ManualExpenseLockDraft } from "./useManualExpenseLockDraft";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import {
  draftFxFields,
  manualExpenseDraftContentKey,
  peekManualExpenseSessionDraftWithRev,
  type ManualExpenseDraftBaseline,
} from "./useManualExpenseSessionDraft";

/**
 * Baseline після відновлення форми з чернетки замку. Охоронна ревізія береться
 * з самої чернетки замку (`sessionRev`), а не зі сховища зараз: інша вкладка
 * могла зберегти чи скасувати витрату, поки форма була під замком, і тоді
 * сховище порожнє. `null`/відсутнє поле лишає те, що дав `initNewEntry`.
 */
export function baselineAfterLockRestore(
  b: ManualExpenseDraftBaseline | null,
  restored: ManualExpenseLockDraft,
): ManualExpenseDraftBaseline | null {
  if (!b) return b;
  const rev =
    typeof restored.sessionRev === "string"
      ? restored.sessionRev
      : b.restoredRev;
  if (rev === undefined) return b;
  return {
    ...b,
    restoredRev: rev,
    // Ввід, що не встиг до debounce, відрізняється від `sessionKey` і тому
    // вважається новим; без поля (старі записи) — зміст самої чернетки замку.
    restoredKey:
      typeof restored.sessionKey === "string"
        ? restored.sessionKey
        : manualExpenseDraftContentKey(restored),
  };
}

/** Порожня форма: дефолтна категорія й сьогоднішній день. */
export function emptyExpenseValues(): ExpenseFormValues {
  return {
    description: "",
    amount: "",
    category: DEFAULT_CATEGORY,
    date: toKyivISODate(),
    ...UAH_FIELDS,
  };
}

/**
 * Slug для запису: власна категорія лишається власною (`upgradeCategory` звів
 * би її id до «Інше»), решта нормалізується в межах своєї таксономії.
 */
export function resolveSavedCategory(
  kind: ManualExpenseKind,
  category: string,
  customIds: ReadonlySet<string>,
  customIncomeIds: ReadonlySet<string>,
): string {
  if (kind === "income") {
    return customIncomeIds.has(category)
      ? category
      : upgradeIncomeCategory(category);
  }
  return upgradeCategoryAllowingCustom(category, customIds);
}

/** Початкова категорія нової витрати: prefill, інакше найчастіша, інакше «Інше». */
export function resolveStartCategory(
  initialCategory: string | null | undefined,
  frequentCategories: readonly FrequentCategory[],
  customIds: ReadonlySet<string>,
): string {
  if (initialCategory) {
    return upgradeCategoryAllowingCustom(initialCategory, customIds);
  }
  const top = frequentCategories[0];
  if (!top) return DEFAULT_CATEGORY;
  const manualLabel =
    typeof top.manualLabel === "string" ? top.manualLabel : null;
  const canonicalLabel = top.id ? CANONICAL_TO_MANUAL_LABEL[top.id] : null;
  const topSlug = manualLabel ?? canonicalLabel;
  const upgraded = topSlug ? upgradeCategory(topSlug) : null;
  return upgraded && CATEGORY_SLUGS.includes(upgraded)
    ? upgraded
    : DEFAULT_CATEGORY;
}

type EditableExpense = {
  description?: string;
  amount?: number;
  category?: string;
  date?: string;
  kind?: string;
  type?: string;
  fx?: ManualExpenseFx;
};

/** Значення форми для редагування збереженого запису. */
export function editFormValues(
  expense: EditableExpense,
  customIds: ReadonlySet<string>,
  customIncomeIds: ReadonlySet<string>,
): ExpenseFormValues {
  const isIncome = resolveManualExpenseKind(expense) === "income";
  const raw = String(expense.category ?? "");
  const fx = readManualFx(expense.fx);
  return {
    description: String(expense.description || ""),
    amount: fx
      ? String(fx.amount)
      : expense.amount != null
        ? String(expense.amount)
        : "",
    ...(fx
      ? {
          currency: fx.currency,
          rate: String(fx.uahPerUnit),
          rateOn: fx.asOf ?? OWN_RATE,
        }
      : UAH_FIELDS),
    category: isIncome
      ? customIncomeIds.has(raw)
        ? raw
        : upgradeIncomeCategory(expense.category)
      : upgradeCategoryAllowingCustom(expense.category, customIds),
    date: expense.date ? toKyivISODate(expense.date) : toKyivISODate(),
  };
}

/** Підписи, обраний slug і список slug-ів пікера для поточного типу запису. */
export function buildCategoryView(args: {
  isIncome: boolean;
  category: string;
  sortedCategories: readonly string[];
  customExpenseCategories: readonly CustomCategoryInput[];
  customIncomeCategories: readonly CustomCategoryInput[];
  customIds: ReadonlySet<string>;
  customIncomeIds: ReadonlySet<string>;
}): {
  categoryDisplay: Readonly<Record<string, CategoryDisplay>>;
  categorySlug: string;
  categorySlugs: string[];
} {
  const { isIncome, category, customIds, customIncomeIds } = args;
  // Підписи власних категорій. `tag` — та сама іконка, що й у «Інше»; порожній
  // `label` пропускаємо: фолбек `display[slug]?.label ?? slug` чесніший.
  const customExpenseDisplay: Record<string, CategoryDisplay> =
    Object.fromEntries(
      args.customExpenseCategories
        .filter((c) => c.label)
        .map((c) => [c.id, { iconName: "tag" as const, label: c.label ?? "" }]),
    );
  const categoryDisplay: Readonly<Record<string, CategoryDisplay>> = isIncome
    ? incomeCategoryDisplay(args.customIncomeCategories)
    : { ...CATEGORY_DISPLAY, ...customExpenseDisplay };
  // Нормалізуємо, щоб порівняння зі списком slug-ів було стабільним, навіть
  // якщо legacy-значення проскочить. Дохідна таксономія фіксована, без частоти.
  const categorySlug = category
    ? resolveSavedCategory(
        isIncome ? "income" : "expense",
        category,
        customIds,
        customIncomeIds,
      )
    : "";
  // Власні йдуть у хвіст: частотне сортування рахується лише по вбудованих.
  const categorySlugs: string[] = isIncome
    ? [
        ...INCOME_CATEGORY_SLUGS,
        ...args.customIncomeCategories.map((c) => c.id),
      ]
    : [
        ...args.sortedCategories,
        ...args.customExpenseCategories.map((c) => c.id),
      ];
  return { categoryDisplay, categorySlug, categorySlugs };
}

/**
 * Чи чекає чернетка замку застосунку. Читати синхронно в ефекті аркуша: її
 * `take()` (хук замку) стирає сховище в ефекті, що йде пізніше.
 */
export function lockDraftIsPending(keepDraftUnderLock: boolean): boolean {
  return (
    keepDraftUnderLock &&
    peekFormDraft(FORM_DRAFT_IDS.finykManualExpense) !== null
  );
}

/** Базова лінія «брудності» з поточних значень форми. */
export function makeDraftBaseline(
  values: ExpenseFormValues,
  account: ManualAccount,
  flags: Pick<ManualExpenseDraftBaseline, "keepWhenClean" | "neverWrite"> = {},
): ManualExpenseDraftBaseline {
  return { ...values, tags: [], account, ...flags };
}

/**
 * Свіжо відкрита форма без prefill-у: найчастіша категорія, сьогоднішній день.
 * Той самий стан дає «Очистити» у рядку відновлення.
 */
export function freshEntryState(args: {
  frequentCategories: readonly FrequentCategory[];
  customIds: ReadonlySet<string>;
  cashOnHandExists: boolean;
  defaultAccount: ManualAccount;
}): {
  account: ManualAccount;
  values: ExpenseFormValues;
  baseline: ManualExpenseDraftBaseline;
} {
  const values = {
    ...emptyExpenseValues(),
    category: resolveStartCategory(
      null,
      args.frequentCategories,
      args.customIds,
    ),
  };
  const account = args.cashOnHandExists ? args.defaultAccount : null;
  return { account, values, baseline: makeDraftBaseline(values, account) };
}

/** Початковий стан форми ДОДАВАННЯ (не редагування) при відкритті аркуша. */
export function initNewEntry(args: {
  initialCategory: string | null | undefined;
  initialDescription: string | null | undefined;
  initialAmount: number | null | undefined;
  initialDate: string | null | undefined;
  initialCurrency?: string | undefined;
  /** Prefill «Дублювати»: тип, рахунок і теги оригіналу. */
  initialKind?: ManualExpenseKind | null | undefined;
  initialAccount?: ManualAccount | undefined;
  initialTags?: readonly string[] | null | undefined;
  customIncomeIds?: ReadonlySet<string> | undefined;
  frequentCategories: readonly FrequentCategory[];
  customIds: ReadonlySet<string>;
  cashOnHandExists: boolean;
  defaultAccount: ManualAccount;
  /** Чекає чернетка замку: вона перекриє форму, тож чернетку сесії не чіпаємо. */
  lockDraftPending?: boolean;
}): {
  kind: ManualExpenseKind;
  account: ManualAccount;
  /** Теги відновленої чернетки; `null` — чернетки немає. */
  tags: readonly string[] | null;
  restoredKind: ManualExpenseKind | null;
  baseline: ManualExpenseDraftBaseline;
  values: ExpenseFormValues;
} {
  const fresh = freshEntryState(args);
  // Чернетка з памʼяті сесії: лише для чистого відкриття, без prefill-у
  // (чек Сільпо, підказка категорії), який має перевагу.
  const hasPrefill =
    !!args.initialCategory ||
    !!args.initialDescription ||
    args.initialAmount != null ||
    !!args.initialDate ||
    !!args.initialKind ||
    args.initialAccount !== undefined ||
    !!args.initialTags?.length;
  if (args.lockDraftPending) {
    // Чернетка замку перекриє форму. Чернетку сесії НЕ знімаємо, а лише
    // запамʼятовуємо її ревізію: якщо поки форма жила, інша вкладка зберегла
    // чи скасувала цю витрату, форма (без нового вводу) не має її воскресити.
    // `restoredKey` дописує відновлення з замку (`useManualExpenseLockDraft`).
    const rev = peekManualExpenseSessionDraftWithRev()?.rev;
    return {
      kind: "expense",
      account: fresh.account,
      tags: null,
      restoredKind: null,
      baseline:
        rev === undefined
          ? fresh.baseline
          : { ...fresh.baseline, restoredRev: rev },
      values: fresh.values,
    };
  }
  const peeked = hasPrefill ? null : peekManualExpenseSessionDraftWithRev();
  if (peeked) {
    const { draft, rev } = peeked;
    const date = draft.dateIsToday ? toKyivISODate() : draft.date;
    return {
      kind: draft.kind,
      account: draft.account,
      tags: draft.tags,
      restoredKind: draft.kind,
      baseline: {
        ...fresh.baseline,
        restoredRev: rev,
        restoredKey: manualExpenseDraftContentKey({ ...draft, date }),
      },
      values: {
        description: draft.description,
        amount: draft.amount,
        category: draft.category,
        // Дата, яку людина не міняла («сьогодні» тоді), стає сьогоднішньою тепер.
        date,
        ...draftFxFields(draft),
      },
    };
  }
  const kind: ManualExpenseKind =
    args.initialKind === "income" ? "income" : "expense";
  const account: ManualAccount =
    args.initialAccount !== undefined && args.cashOnHandExists
      ? args.initialAccount
      : fresh.account;
  const values: ExpenseFormValues = {
    description:
      typeof args.initialDescription === "string"
        ? args.initialDescription
        : "",
    amount: args.initialAmount != null ? String(args.initialAmount) : "",
    category:
      kind === "income" && args.initialCategory
        ? args.customIncomeIds?.has(args.initialCategory)
          ? args.initialCategory
          : upgradeIncomeCategory(args.initialCategory)
        : resolveStartCategory(
            args.initialCategory,
            args.frequentCategories,
            args.customIds,
          ),
    date: args.initialDate || toKyivISODate(),
    ...UAH_FIELDS,
    // Повтор бере валюту, а курс свіжий: його підтягне форма.
    ...(args.initialCurrency ? { currency: args.initialCurrency } : {}),
  };
  const tags = args.initialTags?.length ? args.initialTags : null;
  return {
    kind,
    account,
    tags,
    restoredKind: null,
    // Теги prefill-у входять у базову лінію: форма «Дублювати» без змін не
    // вважається брудною й не затирає справжню чернетку.
    baseline: {
      ...makeDraftBaseline(values, account, { keepWhenClean: hasPrefill }),
      tags: tags ?? [],
    },
    values,
  };
}

/** Заголовок аркуша (він же підпис головної кнопки створення). */
export function manualSheetTitle(
  isEditing: boolean,
  isIncome: boolean,
  savedName?: string | undefined,
): string {
  if (isEditing && savedName?.trim()) return savedName.trim();
  if (isEditing)
    return isIncome ? "Редагувати надходження" : "Редагувати витрату";
  return isIncome ? "Додати надходження" : "Додати витрату";
}
