/**
 * Status: Active
 *
 * Контракт `POST /api/chat/attachments/recognize`: пачка файлів із чату →
 * записи стандартного конверта `{ kind, sourceApp, files, confidence, data,
 * checks }` (спека `docs/work/specs/hubchat-attachments.md` § Конвеєр).
 *
 * `data` кожного типу вже нормалізована сервером: одиниці приведені (вага в
 * кг), числа обрізані до меж нижче, каталожні id перевірені. Модель тут не
 * віддає нічого напряму, тож межі схем діють як останній запобіжник, а не як
 * парсер сирого виводу.
 */
import { z } from "zod";
import { WORKOUT_SET_TYPES } from "../fizruk/exerciseMeasure";
import { ReceiptDraftSchema } from "./receipts";

/** До 10 файлів на повідомлення (рішення власника). */
export const ATTACHMENTS_MAX_FILES = 10;
/** До 20 МБ декодованих байтів на пачку (рішення власника). */
export const ATTACHMENTS_MAX_BATCH_BYTES = 20 * 1024 * 1024;
/** Стеля одного файлу: як у фото їжі й чека (`validateImageBase64`, 5 МБ). */
export const ATTACHMENTS_MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Картинки (PR-1) і PDF (PR-5). Таблиці йдуть окремим ендпоінтом (`attachmentTables.ts`). */
export const ATTACHMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export const ATTACHMENT_PDF_MIME = "application/pdf";
/** До 10 сторінок на PDF; стеля байтів та сама, що в картинки. */
export const ATTACHMENTS_MAX_PDF_PAGES = 10;

export const ATTACHMENT_KINDS = [
  "workout",
  "receipt",
  "meal",
  "training_plan",
  "meal_plan",
  "other",
] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const shortText = z.string().max(200);
const confidence01 = z.number().min(0).max(1);

export const AttachmentFileSchema = z.object({
  mime_type: z.enum(ATTACHMENT_MIME_TYPES),
  // base64 від 5 МБ — це ~6,7 млн символів; 7 млн, як у `AnalyzePhotoSchema`.
  data_base64: z.string().min(100).max(7_000_000),
});

export const AttachmentRecognizeRequestSchema = z.object({
  files: z.array(AttachmentFileSchema).min(1).max(ATTACHMENTS_MAX_FILES),
  /** Сьогоднішня дата пристрою (ADR-0078): підказка моделі для «вчора», «Пн». */
  today: z.string().regex(DAY_KEY).optional(),
});
export type AttachmentRecognizeRequest = z.infer<
  typeof AttachmentRecognizeRequestSchema
>;

// ─────────────────────────── workout ───────────────────────────

export const AttachmentWorkoutSetSchema = z.object({
  /** Кілограми; фунти сервер переводить сам. */
  weight: z.number().min(0).max(2000).nullable(),
  reps: z.number().int().min(0).max(1000).nullable(),
  durationSec: z.number().int().min(0).max(86_400).nullable(),
  distanceM: z.number().min(0).max(1_000_000).nullable(),
  setType: z.enum(WORKOUT_SET_TYPES).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  /**
   * Індекс файлу запиту, на якому видно цей підхід. За ним веб-клієнт читає
   * колір смужки підходу з оригіналу скріна (GymUp, § Тренування спеки).
   */
  file: z
    .number()
    .int()
    .min(0)
    .max(ATTACHMENTS_MAX_FILES - 1)
    .nullable(),
});

const ShownTotalsSchema = z.object({
  tonnageKg: z.number().min(0).nullable(),
  reps: z.number().int().min(0).nullable(),
  sets: z.number().int().min(0).nullable(),
});

export const AttachmentWorkoutExerciseSchema = z.object({
  /** Назва вправи так, як її показав застосунок. */
  nameSource: shortText,
  /** Id з каталогу Фізрука або `null`, коли модель не знайшла збігу. */
  catalogId: z.string().max(100).nullable(),
  matchConfidence: confidence01,
  sets: z.array(AttachmentWorkoutSetSchema).max(60),
  /** Підсумки вправи з екрана, якщо застосунок їх показує. */
  shownTotals: ShownTotalsSchema.nullable(),
});

export const AttachmentWorkoutSchema = z.object({
  date: z.string().regex(DAY_KEY).nullable(),
  /** `HH:MM`, якщо застосунок показує час початку. */
  startTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable(),
  durationSec: z.number().int().min(0).max(86_400).nullable(),
  exercises: z.array(AttachmentWorkoutExerciseSchema).max(40),
  shownTotals: ShownTotalsSchema.nullable(),
});
export type AttachmentWorkout = z.infer<typeof AttachmentWorkoutSchema>;

// ───────────────────────────── meal ─────────────────────────────

const MacrosSchema = z.object({
  kcal: z.number().min(0).nullable(),
  protein_g: z.number().min(0).nullable(),
  fat_g: z.number().min(0).nullable(),
  carbs_g: z.number().min(0).nullable(),
});

/** Та сама форма, що `NutritionPhotoResult` (`normalizePhotoResult`). */
export const AttachmentMealSchema = z.object({
  isFood: z.boolean(),
  notFoodKind: z.enum(["animal", "person", "other"]).nullable(),
  notFoodHint: z.enum(["receipt", "menu"]).optional(),
  dishName: z.string(),
  confidence: confidence01,
  portion: z
    .object({
      label: z.string().nullable(),
      gramsApprox: z.number().nullable(),
    })
    .nullable(),
  ingredients: z.array(
    z.object({ name: z.string(), notes: z.string().nullable() }),
  ),
  items: z.array(
    z.object({
      name: z.string(),
      macros: MacrosSchema,
      gramsApprox: z.number().nullable(),
      confidence: confidence01,
    }),
  ),
  macros: MacrosSchema,
  questions: z.array(z.string()),
});
export type AttachmentMeal = z.infer<typeof AttachmentMealSchema>;

// ───────────────────────── training_plan ─────────────────────────

export const AttachmentTrainingPlanSchema = z.object({
  title: shortText.nullable(),
  days: z
    .array(
      z.object({
        label: shortText,
        exercises: z
          .array(
            z.object({
              nameSource: shortText,
              catalogId: z.string().max(100).nullable(),
              matchConfidence: confidence01,
              sets: z.number().int().min(0).max(100).nullable(),
              /** Рядком, бо плани пишуть діапазони: «8-12», «до відмови». */
              reps: z.string().max(40).nullable(),
              weight: z.number().min(0).max(2000).nullable(),
              notes: shortText.nullable(),
            }),
          )
          .max(40),
      }),
    )
    .max(14),
});
export type AttachmentTrainingPlan = z.infer<
  typeof AttachmentTrainingPlanSchema
>;

// ─────────────────────────── meal_plan ───────────────────────────

export const AttachmentMealPlanSchema = z.object({
  title: shortText.nullable(),
  days: z
    .array(
      z.object({
        label: shortText,
        meals: z
          .array(
            z.object({
              name: shortText,
              time: z.string().max(20).nullable(),
              kcal: z.number().min(0).max(20_000).nullable(),
              notes: shortText.nullable(),
            }),
          )
          .max(20),
      }),
    )
    .max(14),
});
export type AttachmentMealPlan = z.infer<typeof AttachmentMealPlanSchema>;

// ───────────────────────────── other ─────────────────────────────

export const AttachmentOtherSchema = z.object({
  /** Текстовий опис для ходу чату; у чат іде як недовірений вміст. */
  description: z.string().max(4000),
});

// ─────────────────────────── конверт ───────────────────────────

export const ATTACHMENT_CHECK_CODES = [
  "exercise_tonnage",
  "exercise_reps",
  "exercise_sets",
  "total_tonnage",
  "total_reps",
  "total_sets",
  "receipt_items_sum",
] as const;

export const AttachmentCheckSchema = z.object({
  code: z.enum(ATTACHMENT_CHECK_CODES),
  ok: z.boolean(),
  /** Значення з екрана. */
  expected: z.number(),
  /** Перераховане кодом із витягнутих даних. */
  actual: z.number(),
  exerciseIndex: z.number().int().min(0).nullable(),
});
export type AttachmentCheck = z.infer<typeof AttachmentCheckSchema>;

const recordBase = {
  /** Стабільний у межах відповіді id: `r0`, `r1`, … */
  id: z.string().max(20),
  /** Назва застосунку-джерела, якщо модель її впізнала (`GymUp`, `Strong`). */
  sourceApp: z.string().max(60).nullable(),
  /** Індекси файлів запиту, з яких складено запис. */
  files: z.array(
    z
      .number()
      .int()
      .min(0)
      .max(ATTACHMENTS_MAX_FILES - 1),
  ),
  confidence: confidence01,
  /**
   * `quota_exceeded`: тип розпізнано, але його тижневе відро вичерпане.
   * `data` тоді `null`, `quotaCode` каже, який пейвол показати.
   */
  status: z.enum(["ok", "quota_exceeded"]),
  quotaCode: z.string().max(40).optional(),
  checks: z.array(AttachmentCheckSchema),
};

export const AttachmentRecordSchema = z.discriminatedUnion("kind", [
  z.object({
    ...recordBase,
    kind: z.literal("workout"),
    data: AttachmentWorkoutSchema.nullable(),
  }),
  z.object({
    ...recordBase,
    kind: z.literal("receipt"),
    data: ReceiptDraftSchema.nullable(),
  }),
  z.object({
    ...recordBase,
    kind: z.literal("meal"),
    data: AttachmentMealSchema.nullable(),
  }),
  z.object({
    ...recordBase,
    kind: z.literal("training_plan"),
    data: AttachmentTrainingPlanSchema.nullable(),
  }),
  z.object({
    ...recordBase,
    kind: z.literal("meal_plan"),
    data: AttachmentMealPlanSchema.nullable(),
  }),
  z.object({
    ...recordBase,
    kind: z.literal("other"),
    data: AttachmentOtherSchema.nullable(),
  }),
]);
export type AttachmentRecord = z.infer<typeof AttachmentRecordSchema>;

export const AttachmentRecognizeResponseSchema = z.object({
  records: z.array(AttachmentRecordSchema),
});
export type AttachmentRecognizeResponse = z.infer<
  typeof AttachmentRecognizeResponseSchema
>;
