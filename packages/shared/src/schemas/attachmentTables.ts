/**
 * Status: Active
 *
 * Таблиці тренувань у чаті (спека `docs/work/specs/hubchat-attachments.md`
 * § PR-5, крок 5c). Контракт `POST /api/chat/attachments/table`: клієнт шле
 * CSV чи XLSX, сервер будує сітку тим самим `@sergeant/tabular-import`, що й
 * імпорт виписок Фініка, і повертає рядки разом із мапою колонок. Експорт
 * Strong впізнається за шапкою без моделі; іншу таблицю мапить модель за
 * шапкою й першими 10 рядками. Файл на сервері не зберігається.
 *
 * Запис картки `workout_table` складає вже клієнт: рядки → чернетка
 * Strong-адаптера → тренування конверта вкладень.
 */
import { z } from "zod";
import { AttachmentWorkoutSchema, type AttachmentRecord } from "./attachments";

export const ATTACHMENT_TABLE_FORMATS = ["csv", "xlsx"] as const;
export type AttachmentTableFormat = (typeof ATTACHMENT_TABLE_FORMATS)[number];

/** Стеля рядків даних: років на п'ять щоденних тренувань зі Strong. */
export const ATTACHMENT_TABLE_MAX_ROWS = 20_000;
/** Скільки рядків під шапкою бачить модель. */
export const ATTACHMENT_TABLE_SAMPLE_ROWS = 10;
/** Стеля колонок і довжини клітинки у відповіді. */
export const ATTACHMENT_TABLE_MAX_COLUMNS = 64;
export const ATTACHMENT_TABLE_MAX_CELL = 200;
/** Тренувань в одній картці: більше не влазить в історію чату. */
export const ATTACHMENT_TABLE_MAX_WORKOUTS = 200;

export const AttachmentTableRequestSchema = z.object({
  format: z.enum(ATTACHMENT_TABLE_FORMATS),
  // 5 МБ у base64, як у файлів розпізнавання.
  data_base64: z.string().min(4).max(7_000_000),
});
export type AttachmentTableRequest = z.infer<
  typeof AttachmentTableRequestSchema
>;

const column = z
  .number()
  .int()
  .min(0)
  .max(ATTACHMENT_TABLE_MAX_COLUMNS - 1);

/**
 * Індекси колонок таблиці (0 = перша). `date` і `exercise` обовʼязкові,
 * решта `null`, коли такої колонки немає.
 */
export const AttachmentTableColumnsSchema = z.object({
  date: column,
  exercise: column,
  workoutName: column.nullable(),
  duration: column.nullable(),
  setOrder: column.nullable(),
  weight: column.nullable(),
  reps: column.nullable(),
  distance: column.nullable(),
  seconds: column.nullable(),
  rpe: column.nullable(),
});
export type AttachmentTableColumns = z.infer<
  typeof AttachmentTableColumnsSchema
>;

export const AttachmentTableMappingSchema = z.object({
  columns: AttachmentTableColumnsSchema,
  weightUnit: z.enum(["kg", "lb"]),
  distanceUnit: z.enum(["m", "km", "mi"]),
  /** Порядок частин дати: `2026-12-14`, `14.12.2026`, `12/14/2026`. */
  dateOrder: z.enum(["ymd", "dmy", "mdy"]),
  /** Тривалість тренування: текст Strong (`1h 12m`), хвилини чи секунди. */
  durationUnit: z.enum(["text", "min", "sec"]),
});
export type AttachmentTableMapping = z.infer<
  typeof AttachmentTableMappingSchema
>;

export const AttachmentTableResponseSchema = z.object({
  /** `strong`: шапка експорту Strong, моделі не було. */
  source: z.enum(["strong", "mapped"]),
  header: z
    .array(z.string().max(ATTACHMENT_TABLE_MAX_CELL))
    .max(ATTACHMENT_TABLE_MAX_COLUMNS),
  rows: z
    .array(
      z
        .array(z.string().max(ATTACHMENT_TABLE_MAX_CELL))
        .max(ATTACHMENT_TABLE_MAX_COLUMNS),
    )
    .max(ATTACHMENT_TABLE_MAX_ROWS),
  mapping: AttachmentTableMappingSchema,
});
export type AttachmentTableResponse = z.infer<
  typeof AttachmentTableResponseSchema
>;

/** Дані картки: усі тренування таблиці однією карткою. */
export const AttachmentWorkoutTableSchema = z.object({
  workouts: z.array(AttachmentWorkoutSchema).max(ATTACHMENT_TABLE_MAX_WORKOUTS),
  /** Рядки, які не стали підходом (порожня дата, незнайомий номер). */
  skippedRows: z.number().int().min(0),
});
export type AttachmentWorkoutTable = z.infer<
  typeof AttachmentWorkoutTableSchema
>;

/** Запис картки таблиці; поля ті самі, що в записів розпізнавання. */
export interface AttachmentTableRecord extends Omit<
  Extract<AttachmentRecord, { kind: "workout" }>,
  "kind" | "data"
> {
  kind: "workout_table";
  data: AttachmentWorkoutTable | null;
}

/** Запис будь-якої картки вкладення: розпізнаний сервером або таблиця. */
export type AttachmentCardRecord = AttachmentRecord | AttachmentTableRecord;
export type AttachmentCardKind = AttachmentCardRecord["kind"];
