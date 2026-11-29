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
import type { ExpenseFormValues } from "./manualExpenseForm";
import type { ManualAccount } from "./ManualExpenseAccountSection";
import { peekManualExpenseSessionDraft } from "./useManualExpenseSessionDraft";

/** Порожня форма: дефолтна категорія й сьогоднішній день. */
export function emptyExpenseValues(): ExpenseFormValues {
  return {
    description: "",
    amount: "",
    category: DEFAULT_CATEGORY,
    date: toKyivISODate(),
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
};

/** Значення форми для редагування збереженого запису. */
export function editFormValues(
  expense: EditableExpense,
  customIds: ReadonlySet<string>,
  customIncomeIds: ReadonlySet<string>,
): ExpenseFormValues {
  const isIncome = resolveManualExpenseKind(expense) === "income";
  const raw = String(expense.category ?? "");
  return {
    description: String(expense.description || ""),
    amount: expense.amount != null ? String(expense.amount) : "",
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

/** Початковий стан форми ДОДАВАННЯ (не редагування) при відкритті аркуша. */
export function initNewEntry(args: {
  initialCategory: string | null | undefined;
  initialDescription: string | null | undefined;
  initialAmount: number | null | undefined;
  initialDate: string | null | undefined;
  frequentCategories: readonly FrequentCategory[];
  customIds: ReadonlySet<string>;
  cashOnHandExists: boolean;
  defaultAccount: ManualAccount;
}): {
  kind: ManualExpenseKind;
  account: ManualAccount;
  /** Теги відновленої чернетки; `null` — чернетки немає. */
  tags: readonly string[] | null;
  restoredKind: ManualExpenseKind | null;
  baseline: { category: string; date: string };
  values: ExpenseFormValues;
} {
  const category = resolveStartCategory(
    args.initialCategory,
    args.frequentCategories,
    args.customIds,
  );
  const date = args.initialDate || toKyivISODate();
  const baseline = { category, date };
  // Чернетка з памʼяті сесії: лише для чистого відкриття, без prefill-у
  // (чек Сільпо, підказка категорії), який має перевагу.
  const hasPrefill =
    !!args.initialCategory ||
    !!args.initialDescription ||
    args.initialAmount != null ||
    !!args.initialDate;
  const draft = hasPrefill ? null : peekManualExpenseSessionDraft();
  if (draft) {
    return {
      kind: draft.kind,
      account: draft.account,
      tags: draft.tags,
      restoredKind: draft.kind,
      baseline,
      values: {
        description: draft.description,
        amount: draft.amount,
        category: draft.category,
        date: draft.date,
      },
    };
  }
  return {
    kind: "expense",
    account: args.cashOnHandExists ? args.defaultAccount : null,
    tags: null,
    restoredKind: null,
    baseline,
    values: {
      description:
        typeof args.initialDescription === "string"
          ? args.initialDescription
          : "",
      amount: args.initialAmount != null ? String(args.initialAmount) : "",
      category,
      date,
    },
  };
}

/** Заголовок аркуша (він же підпис головної кнопки створення). */
export function manualSheetTitle(
  isEditing: boolean,
  isIncome: boolean,
): string {
  if (isEditing)
    return isIncome ? "Редагувати надходження" : "Редагувати витрату";
  return isIncome ? "Додати надходження" : "Додати витрату";
}
