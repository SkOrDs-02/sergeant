import { z } from "zod";

/**
 * Persisted shape of `STORAGE_KEYS.FIZRUK_BARBELL_SETTINGS`. Усі поля
 * необовʼязкові: відсутнє = дефолт (гриф 20 кг, усі диски, усі кроки).
 */
export const BarbellSettingsSchema = z
  .object({
    barKg: z.number().positive().optional(),
    /** Номінали, яких у залі немає. */
    missingPlates: z.array(z.number().positive()).optional(),
    /** Вправа → кроки розминки, які людина лишила минулого разу. */
    warmupByExercise: z.record(z.string(), z.array(z.string())).optional(),
  })
  .passthrough();

export type BarbellSettings = z.infer<typeof BarbellSettingsSchema>;
