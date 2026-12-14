/**
 * Status: Active
 *
 * Сітка таблиці тренувань із чату (крок 5c спеки
 * `docs/work/specs/hubchat-attachments.md`): той самий
 * `gridFromTabularFile`, що в імпорту виписок Фініка, далі шапка, рядки
 * даних і впізнання експорту Strong за шапкою. Модель тут не потрібна.
 */
import {
  ATTACHMENT_TABLE_MAX_CELL,
  ATTACHMENT_TABLE_MAX_COLUMNS,
  ATTACHMENT_TABLE_MAX_ROWS,
  type AttachmentTableMapping,
} from "@sergeant/shared";
import {
  gridFromTabularFile,
  isBlankRow,
  TabularImportError,
} from "@sergeant/tabular-import";
import { AppError } from "../../obs/errors.js";

/** Слова шапки журналу тренувань: за ними шукається рядок назв колонок. */
const HEADER_HINTS = [
  "date",
  "exercise",
  "weight",
  "reps",
  "set",
  "дата",
  "вправа",
  "вага",
  "повтор",
  "підхід",
] as const;

/** Колонки експорту Strong (`strongImport.ts` у web). */
const STRONG_COLUMNS = {
  date: "Date",
  workoutName: "Workout Name",
  duration: "Duration",
  exercise: "Exercise Name",
  setOrder: "Set Order",
  weight: "Weight",
  reps: "Reps",
  distance: "Distance",
  seconds: "Seconds",
  rpe: "RPE",
} as const;

export interface TableGrid {
  header: string[];
  rows: string[][];
}

const TABULAR_ERRORS: Record<
  TabularImportError["code"],
  { status: number; code: string; message: string }
> = {
  empty_file: {
    status: 400,
    code: "TABLE_EMPTY",
    message: "Таблиця порожня.",
  },
  too_large: {
    status: 413,
    code: "TOO_LARGE",
    message: "Файл завеликий, до 5 МБ.",
  },
  too_many_rows: {
    status: 413,
    code: "TABLE_TOO_MANY_ROWS",
    message: "Забагато рядків, до 20 000 за раз.",
  },
  pdf_not_supported: {
    status: 415,
    code: "TABLE_UNREADABLE",
    message: "Це не таблиця.",
  },
  legacy_xls: {
    status: 415,
    code: "TABLE_LEGACY_XLS",
    message: "Старий формат .xls не читається, збережи як .xlsx чи .csv.",
  },
  unreadable_workbook: {
    status: 400,
    code: "TABLE_UNREADABLE",
    message: "Не вдалося прочитати таблицю.",
  },
  unreadable_table: {
    status: 400,
    code: "TABLE_UNREADABLE",
    message: "Не вдалося прочитати таблицю.",
  },
  no_table: {
    status: 400,
    code: "TABLE_EMPTY",
    message: "Таблиця порожня.",
  },
};

function tabularError(err: TabularImportError): AppError {
  const e = TABULAR_ERRORS[err.code];
  return new AppError(e.message, { status: e.status, code: e.code });
}

export const TABLE_MAX_TOTAL_CHARS = 6_000_000;

function cell(v: string | undefined): string {
  return (v ?? "").trim().slice(0, ATTACHMENT_TABLE_MAX_CELL);
}

/** Шапка й рядки даних; порожні рядки відкинуто, клітинки обрізано. */
export function readTableGrid(bytes: Buffer): TableGrid {
  let grid;
  try {
    grid = gridFromTabularFile(bytes, HEADER_HINTS, ATTACHMENT_TABLE_MAX_ROWS);
  } catch (err) {
    if (err instanceof TabularImportError) throw tabularError(err);
    throw err;
  }
  const width = (row: string[]) =>
    row.slice(0, ATTACHMENT_TABLE_MAX_COLUMNS).map(cell);
  const header = width(grid.rows[grid.headerRowIndex] ?? []).map((h, i) =>
    i === 0 ? h.replace(/^\uFEFF/, "") : h,
  );
  const rows = grid.rows
    .slice(grid.headerRowIndex + 1)
    .filter((r) => !isBlankRow(r))
    .map(width);
  if (header.filter(Boolean).length < 2 || rows.length === 0) {
    throw tabularError(new TabularImportError("no_table"));
  }
  if (rows.length > ATTACHMENT_TABLE_MAX_ROWS) {
    throw tabularError(new TabularImportError("too_many_rows"));
  }
  // Стеля на весь текст відповіді: 5 МБ XLSX зі спільними рядками
  // розгортається в сотні мегабайт JSON, якщо кожна клітинка посилається
  // на той самий довгий рядок. Справжній експорт Strong на 20 000 рядків
  // займає ~2,5 млн символів.
  let chars = 0;
  for (const r of rows) {
    for (const c of r) chars += c.length;
    if (chars > TABLE_MAX_TOTAL_CHARS) {
      throw tabularError(new TabularImportError("too_many_rows"));
    }
  }
  return { header, rows };
}

/** Мапа експорту Strong або `null`, коли якоїсь колонки Strong немає. */
export function strongMapping(header: string[]): AttachmentTableMapping | null {
  const columns: Record<string, number> = {};
  for (const [field, name] of Object.entries(STRONG_COLUMNS)) {
    const at = header.indexOf(name);
    if (at < 0) return null;
    columns[field] = at;
  }
  return {
    columns: columns as AttachmentTableMapping["columns"],
    // Одиниць у файлі Strong немає: кілограми за замовчуванням, картка
    // дає перемкнути, дистанцію вгадує клієнт за числами.
    weightUnit: "kg",
    distanceUnit: "m",
    dateOrder: "ymd",
    durationUnit: "text",
  };
}
