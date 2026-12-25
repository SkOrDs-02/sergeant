// Zod-схеми доменних сутностей модуля ФІНІК.
// Використовуються typedStore та валідацією читання бюджетів зі сховища, щоб
// ловити биті дані на read-time замість crash'у пізніше по ланцюжку.

import { z } from "zod";
import { amountMinorSchema, boundedDayKeySchema } from "./bounds";

export const BudgetTypeSchema = z.enum(["limit", "goal"]);

// Goal-бюджети не мають ліміту (у формі `limit` лишається "" після spread
// з initial-state у Budgets.jsx), тому `limit` опціональний. Preprocess
// нормалізує "" / null / NaN до undefined — без цього legacy goal-записи
// мовчки відфільтровувалися б під час читання бюджетів.
const optionalNumberSchema = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") {
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return v;
}, z.number().finite().optional());

export const BudgetSchema = z
  .object({
    id: z.string().min(1),
    type: BudgetTypeSchema.optional(),
    limit: optionalNumberSchema,
    categoryId: z.string().optional(),
    // Мульти-категорійний ліміт (2026-08-25). Legacy-записи поля не мають;
    // `categoryId` лишається першою категорією набору для старих читачів.
    categoryIds: z.array(z.string()).optional(),
    label: z.string().optional(),
    target: optionalNumberSchema,
    current: optionalNumberSchema,
  })
  .passthrough();

export const BudgetsSchema = z.array(BudgetSchema);

export type BudgetParsed = z.infer<typeof BudgetSchema>;

// Тіло `POST /api/v1/finyk/manual-expenses` — ручна (не-Mono) витрата.
//
// Money-інваріант (Hard Rule #1): `amount` приходить у КОПІЙКАХ як `number`
// (minor units, завжди додатнє ціле). На рівні persistence ми конвертуємо у
// гривні, бо канонічна `ManualExpense`-форма у localStorage
// (`finyk_manual_expenses_v1`) історично зберігає `amount` у гривнях — щоб
// downstream client-міграція з `safeWriteLS` читала однаковий blob.
//
// `date` — Europe/Kyiv day boundary (домен-інваріант), формат `YYYY-MM-DD`.
// Якщо не передано — handler підставляє Kyiv-«сьогодні». UTC-«сьогодні»
// мовчки ламає streak/денні агрегації на межі доби.
export const ManualExpenseCreateSchema = z
  .object({
    amount: amountMinorSchema,
    category: z.string().min(1).max(120),
    date: boundedDayKeySchema.optional(),
    note: z.string().max(500).optional(),
  })
  .strict();

export type ManualExpenseCreate = z.infer<typeof ManualExpenseCreateSchema>;

// Відповідь `POST /api/v1/finyk/manual-expenses` (201). Серіалізатор живе в
// `apps/server/src/modules/finyk/manualExpenses.ts#serializeManualExpense`;
// ця схема — канонічний контракт того shape для api-client (Hard Rule #3:
// server serializer ↔ api-client types ↔ contract test рухаються разом).
// Гроші — у КОПІЙКАХ (`amountKopiykas: number`, Hard Rule #1).
export const ManualExpenseSchema = z.object({
  id: z.string().min(1),
  amountKopiykas: z.number().int().positive(),
  category: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ManualExpenseCreateResponseSchema = z.object({
  ok: z.literal(true),
  expense: ManualExpenseSchema,
});

export type ManualExpense = z.infer<typeof ManualExpenseSchema>;
export type ManualExpenseCreateResponse = z.infer<
  typeof ManualExpenseCreateResponseSchema
>;

// ────────────── Категорія мерчанта від моделі (крок 5 каскаду) ──────────────
//
// Спека `docs/work/specs/finyk-smart-categorization.md`, етап 2. Клієнт питає
// про банківські витрати, яких уся автоматика лишила «Іншим», і (з 2026-12-16)
// про надходження від компаній і ФОП, що лишились «Надходженням». У тілі
// опис операції і MCC (рішення власника 2026-12-14: опис у модель можна), без
// суми, картки, дати й користувача. Ключ мерчанта рахує сервер тією самою
// `normalizeMerchantKey`, що й правила мерчантів; ключ платника надходження
// має префікс `in:` (`incomePayerModelKey`).

/** Скільки мерчантів клієнт може спитати одним запитом. */
export const MERCHANT_CATEGORY_RESOLVE_MAX = 30;
/** Довший опис банк не шле; ліміт тримає вартість запиту до моделі. */
export const MERCHANT_CATEGORY_DESCRIPTION_MAX_LEN = 200;

/** POST /api/finyk/merchant-categories/resolve */
export const MerchantCategoryResolveSchema = z.object({
  merchants: z
    .array(
      z.object({
        description: z
          .string()
          .trim()
          .min(1)
          .max(MERCHANT_CATEGORY_DESCRIPTION_MAX_LEN),
        mcc: z.number().int().min(0).max(9999).nullish(),
        // Надходження питаються про платника-компанію (ключ `in:…`). Без
        // поля це витрата: так шле клієнт до 2026-12-16.
        kind: z.enum(["expense", "income"]).optional(),
      }),
    )
    .min(1)
    .max(MERCHANT_CATEGORY_RESOLVE_MAX),
});
export type MerchantCategoryResolveBody = z.infer<
  typeof MerchantCategoryResolveSchema
>;

export const MerchantCategoryResolveEntrySchema = z.discriminatedUnion(
  "status",
  [
    z.object({
      status: z.literal("resolved"),
      merchantKey: z.string(),
      /**
       * Id категорії витрат, для ключа `in:…` id категорії надходження
       * (`salary`, `freelance`, `cashback`, `pension`, `in_assets`), або
       * `"other"`: модель не знає, і це теж відповідь.
       */
      categoryId: z.string(),
      confidence: z.number().min(0).max(1),
    }),
    z.object({ status: z.literal("pending"), merchantKey: z.string() }),
    /** Ключа немає або автоматика вже знає категорію: модель не питаємо. */
    z.object({ status: z.literal("skipped"), merchantKey: z.string() }),
  ],
);
export type MerchantCategoryResolveEntry = z.infer<
  typeof MerchantCategoryResolveEntrySchema
>;

export const MerchantCategoryResolveResponseSchema = z.object({
  catalogVersion: z.number().int(),
  entries: z.array(MerchantCategoryResolveEntrySchema),
});
export type MerchantCategoryResolveResponse = z.infer<
  typeof MerchantCategoryResolveResponseSchema
>;

/**
 * Валюти, для яких Фінік читає курс НБУ за датою, ISO-4217 числові коди:
 * USD, EUR, PLN, GBP, CHF, CZK. Активи беруть перші дві, ручний запис усі.
 */
export const NBU_RATE_CURRENCY_CODES = [840, 978, 985, 826, 756, 203] as const;
/** Стеля різних дат в одному запиті (= стеля звернень сервера до НБУ). */
export const NBU_RATES_MAX_DATES = 14;

/**
 * POST /api/finyk/nbu-rates: курс НБУ для внесків і повернень валютних
 * активів (спека `finyk-saved-fx-at-contribution.md`).
 */
export const NbuRatesRequestSchema = z.object({
  pairs: z
    .array(
      z.object({
        currencyCode: z.literal(NBU_RATE_CURRENCY_CODES),
        date: boundedDayKeySchema,
      }),
    )
    .min(1)
    .max(NBU_RATES_MAX_DATES * NBU_RATE_CURRENCY_CODES.length)
    .refine(
      (pairs) => new Set(pairs.map((p) => p.date)).size <= NBU_RATES_MAX_DATES,
      `Не більше ${NBU_RATES_MAX_DATES} різних дат на запит`,
    ),
});
export type NbuRatesRequest = z.infer<typeof NbuRatesRequestSchema>;

export const NbuRatesResponseSchema = z.object({
  /** Лише пари, для яких курс є; решта у відповіді відсутні. */
  rates: z.array(
    z.object({
      currencyCode: z.number().int(),
      date: z.string(),
      /** Гривень за одиницю валюти. */
      uahPerUnit: z.number().positive(),
      /** Дата, на яку НБУ реально віддав курс (вихідні беруть пʼятницю). */
      sourceDate: z.string(),
    }),
  ),
});
export type NbuRatesResponse = z.infer<typeof NbuRatesResponseSchema>;
