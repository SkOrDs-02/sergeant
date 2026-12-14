/**
 * Status: Active
 *
 * Таблиця тренувань із чату (крок 5c спеки
 * `docs/work/specs/hubchat-attachments.md`) → чернетка Strong-адаптера.
 * Сервер віддає рядки й мапу колонок; тут рядки переписуються у форму
 * експорту Strong (дата `YYYY-MM-DD HH:MM:SS`, числа з крапкою, номер
 * підходу) і йдуть у той самий `parseStrongWorkoutCsv`, що й імпорт Strong
 * у Фізруку. Групування в тренування, типи підходів і одиниці лишаються
 * одним кодом на обидва входи.
 */
import type {
  AttachmentTableMapping,
  AttachmentTableResponse,
} from "@sergeant/shared";
import {
  guessStrongDistanceUnit,
  parseStrongWorkoutCsv,
  type StrongDistanceUnit,
  type StrongWeightUnit,
  type StrongWorkoutImportDraft,
} from "./strongImport";

const STRONG_HEADER =
  "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE";

/** Час без години в таблиці: полудень, як у `log_workout`. */
const NOON = "12:00:00";

const pad = (n: number) => String(n).padStart(2, "0");

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Excel-серійна дата (днів від 1899-12-30) у Strong-форму. */
function fromExcelSerial(serial: number): string | null {
  if (!(serial > 20_000 && serial < 80_000)) return null;
  const d = new Date(Math.round((serial - 25_569) * 86_400_000));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;
}

/** Перші три літери назви місяця (англ. і укр.) → номер місяця. */
const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  січ: 1,
  лют: 2,
  бер: 3,
  кві: 4,
  тра: 5,
  чер: 6,
  лип: 7,
  сер: 8,
  вер: 9,
  жов: 10,
  лис: 11,
  гру: 12,
};

const TIME_TAIL = String.raw`(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?`;
/** «14 Dec 2026, 18:02», «3 груд. 2026» */
const DAY_MONTH_RE = new RegExp(
  String.raw`^(\d{1,2})\s+(\p{L}+)\.?,?\s+(\d{4})` + TIME_TAIL,
  "u",
);
/** «Dec 14, 2026 6:02» */
const MONTH_DAY_RE = new RegExp(
  String.raw`^(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4})` + TIME_TAIL,
  "u",
);
const NUMERIC_RE = new RegExp(
  String.raw`^(\d{1,4})[-./](\d{1,2})[-./](\d{1,4})` + TIME_TAIL,
);

function monthOf(word: string): number | undefined {
  return MONTHS[word.toLowerCase().slice(0, 3)];
}

/** Рік, місяць, день і час із клітинки за порядком частин. */
function dateParts(
  v: string,
  order: AttachmentTableMapping["dateOrder"],
): [number, number, number, RegExpExecArray] | null {
  const dm = DAY_MONTH_RE.exec(v);
  const dmMonth = dm ? monthOf(dm[2] ?? "") : undefined;
  if (dm && dmMonth) return [Number(dm[3]), dmMonth, Number(dm[1]), dm];
  const md = MONTH_DAY_RE.exec(v);
  const mdMonth = md ? monthOf(md[1] ?? "") : undefined;
  if (md && mdMonth) return [Number(md[3]), mdMonth, Number(md[2]), md];
  const m = NUMERIC_RE.exec(v);
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [y, mo, d] =
    order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  return [y, mo, d, m];
}

/**
 * Дата клітинки у формі Strong або `null`. Двозначний рік читається як
 * 20xx. Неіснуючий день (31.02) відкидається.
 */
export function tableDateToStrong(
  raw: string,
  order: AttachmentTableMapping["dateOrder"],
): string | null {
  const v = raw.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return fromExcelSerial(Number(v));
  const parts = dateParts(v, order);
  if (!parts) return null;
  const [rawYear, mo, d, m] = parts;
  const y = rawYear < 100 ? rawYear + 2000 : rawYear;
  const probe = new Date(y, mo - 1, d);
  /* eslint-disable sergeant-design/prefer-kyiv-time -- ADR-0078: дата тренування в таблиці записана годинником пристрою; тут лише перевірка, що такий день існує */
  const exists =
    probe.getFullYear() === y &&
    probe.getMonth() === mo - 1 &&
    probe.getDate() === d;
  /* eslint-enable sergeant-design/prefer-kyiv-time */
  if (y < 1990 || !exists) return null;
  const time =
    m[4] === undefined
      ? NOON
      : `${pad(Number(m[4]))}:${m[5]}:${pad(Number(m[6] ?? 0))}`;
  return `${y}-${pad(mo)}-${pad(d)} ${time}`;
}

/** Перше число клітинки з крапкою замість коми («62,5 кг» → «62.5»). */
export function tableNumber(raw: string): string {
  const m = /-?\d+(?:[.,]\d+)?/.exec(raw.replace(/\s/g, ""));
  return m ? m[0].replace(",", ".") : "";
}

function durationCell(
  raw: string,
  unit: AttachmentTableMapping["durationUnit"],
): string {
  if (unit === "text") return raw.trim();
  const n = tableNumber(raw);
  if (!n) return "";
  return unit === "min"
    ? `${Math.round(Number(n))}m`
    : `${Math.round(Number(n))}s`;
}

export interface TableStrongResult {
  draft: StrongWorkoutImportDraft;
  /** Рядки без читаної дати чи назви вправи. */
  skippedRows: number;
  weightUnit: StrongWeightUnit;
}

/**
 * Рядки таблиці → чернетка Strong. Номер підходу, якого немає в таблиці,
 * рахується за порядком рядків у межах тренування й вправи. `weightUnit`
 * явний перекриває одиницю з мапи (перемикач у картці).
 */
export function tableToStrongDraft(
  table: AttachmentTableResponse,
  weightUnit: StrongWeightUnit = table.mapping.weightUnit,
): TableStrongResult {
  const { columns: col, dateOrder, durationUnit } = table.mapping;
  const at = (row: readonly string[], i: number | null) =>
    i === null ? "" : (row[i] ?? "").trim();
  const counters = new Map<string, number>();
  const distances: number[] = [];
  const lines: string[] = [STRONG_HEADER];
  let skippedRows = 0;

  for (const row of table.rows) {
    const date = tableDateToStrong(at(row, col.date), dateOrder);
    const exercise = at(row, col.exercise);
    if (!date || !exercise) {
      skippedRows += 1;
      continue;
    }
    let setOrder = at(row, col.setOrder);
    if (!setOrder) {
      const key = `${date}\u0000${exercise}`;
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      setOrder = String(next);
    }
    const distance = tableNumber(at(row, col.distance));
    if (Number(distance) > 0) distances.push(Number(distance));
    lines.push(
      [
        date,
        at(row, col.workoutName),
        durationCell(at(row, col.duration), durationUnit),
        exercise,
        setOrder,
        tableNumber(at(row, col.weight)),
        tableNumber(at(row, col.reps)),
        distance,
        tableNumber(at(row, col.seconds)),
        tableNumber(at(row, col.rpe)),
      ]
        .map(csvCell)
        .join(","),
    );
  }

  // У Strong одиниці дистанції у файлі немає: вгадуємо за числами, як
  // імпорт у Фізруку. Мапа моделі одиницю знає з шапки.
  const distanceUnit: StrongDistanceUnit =
    table.source === "strong"
      ? guessStrongDistanceUnit(distances)
      : table.mapping.distanceUnit;
  const draft =
    lines.length > 1
      ? parseStrongWorkoutCsv(lines.join("\n"), weightUnit, distanceUnit)
      : {
          workouts: [],
          skippedRestTimerRows: 0,
          setCount: 0,
          exerciseNames: [],
        };
  return {
    draft,
    skippedRows: skippedRows + (draft.skippedInvalidRows ?? 0),
    weightUnit,
  };
}
