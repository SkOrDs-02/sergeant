/**
 * Last validated: 2026-09-24
 * Status: Active
 *
 * Pure form helpers for ManualExpenseSheet — schema, amount chips,
 * category sort. Extracted so the sheet stays under Hard Rule #18
 * (`max-lines: 600`). No React.
 */
import { z } from "zod";
import { amountStringToHryvnia } from "@shared/lib/format/amountSchema";
import {
  AMOUNT_ERROR_MESSAGE,
  normalizeAmountInput,
  parseAmountToMinor,
} from "@shared/lib/format/amount";
import {
  classifyDateBound,
  DATE_INVALID_MESSAGE,
} from "@shared/lib/time/dateBounds";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { toKyivISODate } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { finykManualFxMessages as fxCopy } from "@shared/i18n/uk.finykManualFx";
import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";
import {
  MANUAL_FX_CURRENCY_CODES,
  isManualFxCurrency,
  manualFxToUah,
  readManualFx,
  type ManualExpenseFx,
} from "@sergeant/finyk-domain/domain/manualExpenseFx";
import {
  CANONICAL_TO_MANUAL_LABEL,
  type FrequentCategory,
  type FrequentMerchant,
} from "@sergeant/finyk-domain/domain/personalization";
import {
  CATEGORY_SLUGS,
  resolveKnownCategory,
  type CategorySlug,
} from "./manualExpenseCategories";

// Amount suggestion pills. Defaults give a first-run user sane round
// values; personalised «часті» amounts (from top merchants' average
// spend) are merged into the same row and rendered first, marked with
// a small dot so the user can still tell which suggestion is based on
// their own history. One row instead of two separately-labelled rows
// cuts visual chrome without hiding the personalised shortcuts.
const DEFAULT_AMOUNTS = [50, 100, 200, 500];
const MAX_AMOUNT_CHIPS = 6;
const DAY_NOON_UTC = "T12:00:00.000Z";

/**
 * Мить запису для обраного дня. Сьогоднішній день зберігає реальний час
 * (людина записує витрату, коли її зробила, і CSV показує «04:12»), минулий
 * день часу не має: UTC-полудень тримає день-ключ незалежно від часового
 * поясу пристрою, а `isExpenseDayPlaceholder` відрізняє його від справжньої
 * миті (Р6 спеки аналітики v2).
 */
// eslint-disable-next-line no-restricted-syntax -- тут потрібна саме UTC-мить запису (як `updatedAt`), а не київська межа доби: день уже обрано в `dayKey`.
export function toExpenseInstant(dayKey: string, now = new Date()): string {
  if (dayKey === toKyivISODate(now)) return now.toISOString();
  return new Date(Date.parse(`${dayKey}${DAY_NOON_UTC}`)).toISOString();
}

/**
 * Мить, з якою запис збережеться: правка без зміни дня лишає записану мить,
 * інакше кожне виправлення суми переставляло б час запису на час правки.
 */
export function savedExpenseInstant(
  dayKey: string,
  initialDate?: string | null,
): string {
  return initialDate && toKyivISODate(initialDate) === dayKey
    ? initialDate
    : toExpenseInstant(dayKey);
}

/**
 * Чи мітка часу (мс) є плейсхолдером «лише день», а не записаною миттю:
 * UTC-полудень, який ставить `toExpenseInstant`, або UTC-північ старих
 * записів із голим «YYYY-MM-DD». Стеля: справжній запис рівно об одній із
 * цих секунд теж читається як «без часу».
 */
export function isExpenseDayPlaceholder(ms: number): boolean {
  if (!Number.isFinite(ms) || ms <= 0) return true;
  const iso = new Date(ms).toISOString();
  return iso.endsWith(DAY_NOON_UTC) || iso.endsWith("T00:00:00.000Z");
}

export function buildAmountSuggestions(
  frequentMerchants: FrequentMerchant[] | undefined,
) {
  const frequentRaw: number[] = [];
  for (const m of frequentMerchants || []) {
    if (!m || typeof m.total !== "number" || !m.count) continue;
    const avg = Math.round(m.total / m.count);
    if (avg > 0 && !frequentRaw.includes(avg)) frequentRaw.push(avg);
    if (frequentRaw.length >= 3) break;
  }
  const frequent = frequentRaw.map((v) => ({ value: v, personal: true }));
  const quick = DEFAULT_AMOUNTS.filter((v) => !frequentRaw.includes(v)).map(
    (v) => ({ value: v, personal: false }),
  );
  return [...frequent, ...quick].slice(0, MAX_AMOUNT_CHIPS);
}

/**
 * «,5» і «.5» читаємо як 0,50: людина з UA-клавіатури починає дріб із коми, а
 * спільний парсер вимагає цифру перед роздільником. Інші входи не чіпаємо —
 * вони лишаються під канонічними текстами помилок парсера.
 */
export function fixLeadingDecimalAmount(raw: string): string {
  const normalized = normalizeAmountInput(raw);
  return /^[+-]?\.\d/.test(normalized)
    ? normalized.replace(/^([+-]?)\./, "$10.")
    : raw;
}

// `amount` зберігається як string (бо Input value="" легше описується як
// string); межі й нормалізація — у спільному `parseAmountToMinor`.
// description / category / date — string-поля; category стає порожньою
// після зміни типу й вимагає нового вибору. `date`: жорстке вікно плюс
// «не пізніше сьогодні» (запис із майбутньою датою недосяжний у списку, бо
// перемикач місяців уперед не йде); мʼяке вікно рендериться як попередження
// в аркуші.
/**
 * `unchangedDate` — день уже збереженого запису в режимі редагування: старі
 * записи з майбутньою датою (з часів до заборони) можна зберегти без зміни дати;
 * будь-яка інша дата мусить бути не з майбутнього.
 */
export const makeExpenseFormSchema = (unchangedDate: string | null = null) =>
  z
    .object({
      description: z.string().max(NAME_MAX_LEN),
      // Канонічні тексти парсера вже точні («Вкажи суму» для порожнього,
      // «Сума має бути більше 0» для нуля).
      amount: z.string().superRefine((value, ctx) => {
        const parsed = parseAmountToMinor(fixLeadingDecimalAmount(value));
        if (!parsed.ok) {
          ctx.addIssue({
            code: "custom",
            message: AMOUNT_ERROR_MESSAGE[parsed.error],
          });
        }
      }),
      category: z.string().min(1, "Обери категорію"),
      date: z
        .string()
        .refine(
          (v) => v === "" || classifyDateBound(v) !== "invalid",
          DATE_INVALID_MESSAGE,
        )
        .refine(
          (v) =>
            v === "" ||
            classifyDateBound(v) === "invalid" ||
            v <= toKyivISODate() ||
            v === unchangedDate,
          messages.finyk.manualExpenseSheet.dateFuture,
        ),
      /** `"UAH"` або код валюти; тоді `amount` у цій валюті. */
      currency: z.string(),
      /** Гривень за одиницю валюти; порожньо, доки курсу немає. */
      rate: z.string(),
      /** День курсу НБУ, `"own"` для вписаного руками або порожньо. */
      rateOn: z.string(),
    })
    .superRefine((v, ctx) => {
      if (!isManualFxCurrency(v.currency)) return;
      const rate = parseRate(v.rate);
      if (rate === null) {
        ctx.addIssue({
          code: "custom",
          path: ["rate"],
          message: fxCopy.rateError,
        });
        return;
      }
      const amount = amountStringToHryvnia(fixLeadingDecimalAmount(v.amount));
      if (!(amount > 0)) return;
      const uah = parseAmountToMinor(manualFxToUah(amount, rate).toFixed(2));
      if (!uah.ok) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: uah.error === "too-large" ? fxCopy.tooBig : fxCopy.tooSmall,
        });
      }
    });

/**
 * Гривні для write-path. Схема вже гарантує валідність, тож нуль тут —
 * недосяжна гілка, а не тиха втрата даних.
 */
export const expenseAmountHryvnia = (value: string): number =>
  amountStringToHryvnia(fixLeadingDecimalAmount(value));

/** Знак валюти запису; усе, що не з переліку, гривня. */
export function currencySymbol(currency: string): string {
  return isManualFxCurrency(currency)
    ? (CURRENCY_SYMBOL[MANUAL_FX_CURRENCY_CODES[currency]] ?? currency)
    : "₴";
}

/** Курс із поля: «44,75» → 44.75; `null`, коли це не додатне число. */
export function parseRate(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(text)) return null;
  const rate = Number(text);
  return rate > 0 ? rate : null;
}

/** Гривня без курсу: значення полів валюти за замовчуванням. */
export const UAH_FIELDS = { currency: "UAH", rate: "", rateOn: "" } as const;
/** `rateOn` курсу, який вписала людина. */
export const OWN_RATE = "own";

type FxFields = Pick<
  ExpenseFormValues,
  "amount" | "currency" | "rate" | "rateOn"
>;

/** Валюта запису з полів форми; `null` для гривні або доки немає курсу. */
export function expenseFx(values: FxFields): ManualExpenseFx | null {
  return readManualFx({
    currency: values.currency,
    amount: expenseAmountHryvnia(values.amount),
    uahPerUnit: parseRate(values.rate),
    ...(values.rateOn !== OWN_RATE ? { asOf: values.rateOn } : {}),
  });
}

/** Сума запису в гривні; 0, доки валютній сумі бракує курсу. */
export function expenseAmountUah(values: FxFields): number {
  if (!isManualFxCurrency(values.currency)) {
    return expenseAmountHryvnia(values.amount);
  }
  const fx = expenseFx(values);
  return fx ? manualFxToUah(fx.amount, fx.uahPerUnit) : 0;
}

export const expenseFormSchema = makeExpenseFormSchema();

export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;

function frequentCategorySlug(cat: FrequentCategory): CategorySlug | null {
  return cat.manualLabel
    ? resolveKnownCategory(cat.manualLabel)
    : cat.id
      ? resolveKnownCategory(CANONICAL_TO_MANUAL_LABEL[cat.id] ?? null)
      : null;
}

/** Лише категорії, для яких справді є персональна статистика. */
export function getFrequentCategorySlugs(
  frequentCategories: FrequentCategory[] = [],
): CategorySlug[] {
  const seen = new Set<CategorySlug>();
  const result: CategorySlug[] = [];
  for (const category of frequentCategories) {
    const slug = frequentCategorySlug(category);
    if (!slug || !CATEGORY_SLUGS.includes(slug) || seen.has(slug)) continue;
    seen.add(slug);
    result.push(slug);
  }
  return result;
}

/**
 * Сортує доступні підписи категорій за персональною частотою, зберігаючи
 * стабільний порядок для категорій без статистики.
 */
export function sortCategoriesByFrequency(
  frequentCategories: FrequentCategory[] = [],
): CategorySlug[] {
  if (!frequentCategories.length) return CATEGORY_SLUGS;
  const rank = new Map(
    getFrequentCategorySlugs(frequentCategories).map((slug, idx) => [
      slug,
      idx,
    ]),
  );
  const withRank = CATEGORY_SLUGS.map((slug, originalIdx) => ({
    slug,
    rank: rank.has(slug) ? (rank.get(slug) ?? Infinity) : Infinity,
    originalIdx,
  }));
  withRank.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.originalIdx - b.originalIdx;
  });
  return withRank.map((x) => x.slug);
}
