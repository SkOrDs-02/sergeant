// Підшлях, а не барель: `index.ts` ре-експортує ще й `zipReader`/`xlsxGrid`,
// які тягнуть `node:zlib`. У браузері це externalized-модуль, і його імпорт
// валить увесь розділ «Тренування» на старті.
import {
  detectDelimiter,
  isBlankRow,
  tokenizeCsv,
} from "@sergeant/tabular-import/csvParser";
import { FizrukData, type WorkoutSet } from "@sergeant/fizruk-domain";
import {
  catalogMeasure,
  measureToItemType,
  withMeasureMirror,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import { sha256Hex } from "./sha256Hex";
import { matchStrongExerciseName } from "./strongMatch";
import type { StrongExerciseMatch } from "./strongMatch";
import {
  strongDistanceToMeters,
  type StrongDistanceUnit,
} from "./strongDistanceUnit";
import type {
  FizrukDualWriteState,
  FizrukItemSnapshot,
  FizrukMeasurementSnapshot,
  FizrukSetSnapshot,
  FizrukWorkoutSnapshot,
} from "./sqliteWriter/diff";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  peekFizrukDualWriteState,
} from "./fizrukDualWriteState";
import { triggerFizrukDualWrite } from "./sqliteWriter";

export { matchStrongExerciseName } from "./strongMatch";
export type { StrongExerciseMatch } from "./strongMatch";
export {
  guessStrongDistanceUnit,
  type StrongDistanceUnit,
} from "./strongDistanceUnit";

export type StrongWeightUnit = "kg" | "lb";
export type StrongImportItemType = "strength" | "time" | "distance";

const WORKOUT_HEADER = [
  "Date",
  "Workout Name",
  "Duration",
  "Exercise Name",
  "Set Order",
  "Weight",
  "Reps",
  "Distance",
  "Seconds",
  "RPE",
] as const;

const WEIGHT_HEADER = ["Date", "Measurement Type", "Value", "Unit", "Source"];

const LB_TO_KG = 0.45359237;

export class StrongImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrongImportError";
  }
}

/** Тип підходу Strong `Set Order` = `W` / `D` / `F` -> тип підходу домену. */
export type StrongSetType = "warmup" | "drop" | "failure";

export interface StrongImportSet {
  readonly setOrder: number;
  /** Відсутній = звичайний підхід. */
  readonly setType?: StrongSetType;
  readonly weightKg: number;
  readonly reps: number;
  readonly distanceM: number;
  readonly seconds: number;
  readonly rpe: number | null;
}

export interface StrongImportItem {
  readonly strongName: string;
  readonly type: StrongImportItemType;
  readonly sets: readonly StrongImportSet[];
  readonly distanceM: number;
  readonly durationSec: number;
}

export interface StrongImportWorkout {
  readonly strongDate: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly note: string;
  readonly items: readonly StrongImportItem[];
}

export interface StrongWorkoutImportDraft {
  readonly workouts: readonly StrongImportWorkout[];
  readonly skippedRestTimerRows: number;
  /** Рядки з нерозпізнаним `Set Order`: пропущені, імпорт не падає. */
  readonly skippedInvalidRows?: number;
  readonly setCount: number;
  readonly exerciseNames: readonly string[];
}

export interface StrongWeightImportDraft {
  readonly measurements: readonly FizrukMeasurementSnapshot[];
}

export type StrongImportSelection = Readonly<
  Record<string, string | null | undefined>
>;

export interface StrongImportBuildResult {
  readonly next: FizrukDualWriteState;
  readonly importedWorkoutCount: number;
  readonly importedSetCount: number;
  readonly skippedExerciseNames: readonly string[];
}

interface StrongRow {
  date: string;
  workoutName: string;
  duration: string;
  exerciseName: string;
  setOrder: string;
  weight: string;
  reps: string;
  distance: string;
  seconds: string;
  rpe: string;
}

/**
 * `distanceUnit`: одиниця колонки `Distance`. У файлі її немає, обирає
 * людина (`StrongImportReview`); дефолт `m` лише для викликів без дистанцій.
 */
export function parseStrongWorkoutCsv(
  text: string,
  weightUnit: StrongWeightUnit,
  distanceUnit: StrongDistanceUnit = "m",
): StrongWorkoutImportDraft {
  const rows = parseCsvRows(text);
  const cols = headerIndex(
    rows[0],
    WORKOUT_HEADER,
    "Strong workout CSV header is unknown",
  );

  const workouts = new Map<
    string,
    {
      note: string;
      startedAt: string;
      durationSec: number;
      items: Map<string, { rows: StrongImportSet[]; order: number }>;
    }
  >();
  let skippedRestTimerRows = 0;
  let skippedInvalidRows = 0;
  let setCount = 0;
  const exerciseNames = new Set<string>();

  rows.slice(1).forEach((raw, index) => {
    if (isBlankRow(raw)) return;
    const row = toWorkoutRow(raw, cols);
    if (row.setOrder.trim() === "Rest Timer") {
      skippedRestTimerRows += 1;
      return;
    }

    const date = row.date.trim();
    const exerciseName = row.exerciseName.trim();
    if (!date || !exerciseName) {
      throw new StrongImportError(`Strong row ${index + 2} is missing data`);
    }
    const setMark = parseSetOrder(row.setOrder);
    if (!setMark) {
      // Незнайомий `Set Order`: пропускаємо рядок, а не валимо весь файл.
      skippedInvalidRows += 1;
      return;
    }

    const workout = workouts.get(date) ?? {
      note: row.workoutName.trim(),
      startedAt: parseStrongDate(date, index + 2),
      durationSec: parseStrongDurationSec(row.duration),
      items: new Map(),
    };
    const item = workout.items.get(exerciseName) ?? {
      rows: [] as StrongImportSet[],
      order: workout.items.size,
    };
    const distanceM = strongDistanceToMeters(
      parseNumber(row.distance),
      distanceUnit,
    );
    // Рядки лишаються в порядку файлу: повторний блок тієї самої вправи в
    // одному тренуванні ДОДАЄТЬСЯ, а не затирає підходи з тим самим номером.
    item.rows.push({
      setOrder: setMark.order ?? item.rows.length + 1,
      ...(setMark.type ? { setType: setMark.type } : {}),
      weightKg: nonNegative(weightToKg(parseNumber(row.weight), weightUnit)),
      reps: nonNegative(Math.round(parseNumber(row.reps))),
      distanceM,
      seconds: nonNegative(parseNumber(row.seconds)),
      rpe: parseOptionalNumber(row.rpe),
    });
    workout.items.set(exerciseName, item);
    workouts.set(date, workout);
    exerciseNames.add(exerciseName);
    setCount += 1;
  });

  const parsedWorkouts = [...workouts.entries()].map(([date, workout]) => ({
    strongDate: date,
    startedAt: workout.startedAt,
    endedAt: new Date(
      new Date(workout.startedAt).getTime() + workout.durationSec * 1000,
    ).toISOString(),
    note: workout.note,
    items: [...workout.items.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([strongName, item]) => {
        const sets = item.rows;
        const distanceM = sum(sets.map((set) => set.distanceM));
        const durationSec = sum(sets.map((set) => set.seconds));
        return {
          strongName,
          type: itemType(sets),
          sets,
          distanceM,
          durationSec,
        };
      }),
  }));

  return {
    workouts: parsedWorkouts,
    skippedRestTimerRows,
    skippedInvalidRows,
    setCount,
    exerciseNames: [...exerciseNames].sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Ненульові значення колонки `Distance` у рядках-підходах, як у файлі (без
 * перерахунку): за ними UI вирішує, чи питати одиницю, і підказує дефолт.
 * Нечитаний файл дає порожній список: помилку покаже сам парсер.
 */
export function scanStrongDistances(text: string): number[] {
  try {
    const rows = parseCsvRows(text);
    const cols = headerIndex(rows[0], WORKOUT_HEADER, "");
    const out: number[] = [];
    for (const raw of rows.slice(1)) {
      const row = toWorkoutRow(raw, cols);
      if (row.setOrder.trim() === "Rest Timer") continue;
      const value = parseNumber(row.distance);
      if (value > 0) out.push(value);
    }
    return out;
  } catch {
    return [];
  }
}

export function parseStrongWeightCsv(
  text: string,
  idNamespace: string,
): StrongWeightImportDraft {
  const rows = parseCsvRows(text);
  const cols = headerIndex(
    rows[0],
    WEIGHT_HEADER,
    "Strong weight CSV header is unknown",
  );

  const measurements: FizrukMeasurementSnapshot[] = [];
  rows.slice(1).forEach((row, index) => {
    if (isBlankRow(row)) return;
    const measurementType = String(row[cols["Measurement Type"] ?? -1] ?? "")
      .trim()
      .toLowerCase();
    if (measurementType !== "weight") return;
    const rawDate = String(row[cols["Date"] ?? -1] ?? "");
    const at = parseStrongDate(rawDate, index + 2);
    const unit = normalizeWeightUnit(String(row[cols["Unit"] ?? -1] ?? ""));
    const weightKg = nonNegative(
      weightToKg(parseNumber(String(row[cols["Value"] ?? -1] ?? "")), unit),
    );
    measurements.push({
      id: measurementId(idNamespace, rawDate),
      at,
      weightKg,
    });
  });

  return { measurements };
}

export function matchStrongExercises(
  draft: StrongWorkoutImportDraft,
  pool: readonly FizrukData.RawExerciseDef[] = FizrukData.EXERCISES,
): StrongExerciseMatch[] {
  return draft.exerciseNames.map((strongName) =>
    matchStrongExerciseName(strongName, pool),
  );
}

export function buildStrongImportState(
  prev: FizrukDualWriteState,
  draft: StrongWorkoutImportDraft,
  matches: readonly StrongExerciseMatch[],
  selection: StrongImportSelection,
  idNamespace: string,
  weightDraft: StrongWeightImportDraft = { measurements: [] },
  pool: readonly FizrukData.RawExerciseDef[] = FizrukData.EXERCISES,
): StrongImportBuildResult {
  const matchByName = new Map(
    matches.map((match) => [match.strongName, match]),
  );
  const exerciseById = new Map(pool.map((exercise) => [exercise.id, exercise]));
  const workouts = [...prev.workouts];
  const skippedExerciseNames = new Set<string>();
  let importedSetCount = 0;
  // Рахуємо тренування, які РЕАЛЬНО лягли в стан, а не всі розпарсені:
  // цикл нижче пропускає (`continue`) тренування, у якому жодна вправа не
  // зіставилась із каталогом. До 2026-09-02 тут повертався
  // `draft.workouts.length`, тож тост рапортував «успішно» про рядки, що
  // мовчки зникли.
  let importedWorkoutCount = 0;

  for (const workout of draft.workouts) {
    const importedItems: FizrukItemSnapshot[] = [];
    for (const item of workout.items) {
      const exerciseId =
        selection[item.strongName] ??
        matchByName.get(item.strongName)?.autoExerciseId ??
        null;
      const exercise = exerciseId ? exerciseById.get(exerciseId) : null;
      if (!exercise) {
        skippedExerciseNames.add(item.strongName);
        continue;
      }
      importedItems.push(
        toSnapshotItem(idNamespace, workout.strongDate, item, exercise),
      );
      importedSetCount += item.sets.length;
    }
    if (importedItems.length === 0) continue;

    const snapshot: FizrukWorkoutSnapshot = {
      id: workoutId(idNamespace, workout.strongDate),
      startedAt: workout.startedAt,
      endedAt: workout.endedAt,
      items: importedItems,
      groups: [],
      warmup: null,
      cooldown: null,
      note: workout.note,
      wellbeing: null,
    };
    // Замінюємо лише ІМПОРТОВАНЕ: за тим самим id або за `startedAt` у
    // рядка зі старим id Strong-імпорту (`strong_w_…`, id до 64-бітного
    // хешу). Нативне тренування з тим самим стартом не чіпаємо.
    const existingIndex = workouts.findIndex(
      (w) =>
        w.id === snapshot.id ||
        (w.startedAt === snapshot.startedAt && w.id.startsWith("strong_w_")),
    );
    if (existingIndex >= 0) workouts[existingIndex] = snapshot;
    else workouts.push(snapshot);
    importedWorkoutCount += 1;
  }

  const measurements = mergeMeasurements(
    prev.measurements,
    weightDraft.measurements,
  );
  workouts.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return {
    next: { ...prev, workouts, measurements },
    importedWorkoutCount,
    importedSetCount,
    skippedExerciseNames: [...skippedExerciseNames].sort((a, b) =>
      a.localeCompare(b),
    ),
  };
}

export function commitStrongImport(
  draft: StrongWorkoutImportDraft,
  matches: readonly StrongExerciseMatch[],
  selection: StrongImportSelection,
  idNamespace: string,
  weightDraft?: StrongWeightImportDraft,
  pool?: readonly FizrukData.RawExerciseDef[],
): StrongImportBuildResult {
  const prev = peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  const result = buildStrongImportState(
    prev,
    draft,
    matches,
    selection,
    idNamespace,
    weightDraft,
    pool,
  );
  triggerFizrukDualWrite(prev, result.next);
  return result;
}

function parseCsvRows(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = detectDelimiter(firstLine);
  const rows = tokenizeCsv(text, delimiter).filter((row) => !isBlankRow(row));
  if (rows.length === 0) throw new StrongImportError("Strong CSV is empty");
  return rows;
}

/**
 * Шукає потрібні колонки за ІМЕНЕМ: Strong додає свої (`Notes`, `Workout
 * Notes` тощо) і міняє їхній порядок, а позиційна перевірка відхиляла такий
 * файл цілком. Бракує обовʼязкової колонки - помилка; зайві колонки ігноруються.
 */
function headerIndex(
  row: readonly string[] | undefined,
  expected: readonly string[],
  message: string,
): Record<string, number> {
  const names = (row ?? []).map((h, i) =>
    (i === 0 ? String(h).replace(/^\uFEFF/, "") : String(h)).trim(),
  );
  const out: Record<string, number> = {};
  for (const name of expected) {
    const at = names.indexOf(name);
    if (at < 0) {
      throw new StrongImportError(
        `${message}. Expected: ${expected.join(",")}`,
      );
    }
    out[name] = at;
  }
  return out;
}

function toWorkoutRow(
  row: readonly string[],
  cols: Record<string, number>,
): StrongRow {
  const at = (name: string) => String(row[cols[name] ?? -1] ?? "");
  return {
    date: at("Date"),
    workoutName: at("Workout Name"),
    duration: at("Duration"),
    exerciseName: at("Exercise Name"),
    setOrder: at("Set Order"),
    weight: at("Weight"),
    reps: at("Reps"),
    distance: at("Distance"),
    seconds: at("Seconds"),
    rpe: at("RPE"),
  };
}

/**
 * `Set Order`: число, або літера типу підходу `W` (розминка), `D` (дроп),
 * `F` (до відмови). Інше -> `null` (рядок пропускається).
 */
function parseSetOrder(
  raw: string,
): { order: number | null; type?: StrongSetType } | null {
  const v = raw.trim().toUpperCase();
  if (v === "W") return { order: null, type: "warmup" };
  if (v === "D") return { order: null, type: "drop" };
  if (v === "F") return { order: null, type: "failure" };
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? { order: Math.round(n) } : null;
}

function nonNegative(v: number): number {
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function parseNumber(raw: string): number {
  if (!raw.trim()) return 0;
  const value = Number(raw.trim());
  return Number.isFinite(value) ? value : 0;
}

function parseOptionalNumber(raw: string): number | null {
  if (!raw.trim()) return null;
  const value = Number(raw.trim());
  return Number.isFinite(value) ? value : null;
}

function parseStrongDate(raw: string, row: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(
    raw.trim(),
  );
  if (!match) throw new StrongImportError(`Strong row ${row} has invalid Date`);
  const [, y, m, d, hh, mm, ss] = match;
  const date = new Date(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss),
  );
  if (Number.isNaN(date.getTime())) {
    throw new StrongImportError(`Strong row ${row} has invalid Date`);
  }
  return date.toISOString();
}

/**
 * Strong пише тривалість як "34s", "1m", "1h 12m" - без секунд у довгих
 * і без хвилин у коротких. `0`, якщо колонка порожня або в незнайомому
 * форматі: краще нульова тривалість, ніж `endedAt: null`, бо порожній
 * `endedAt` у фізруку означає "тренування ще триває" (`ActiveWorkoutPanel`),
 * і імпорт історії перетворювався б на пачку активних сесій з живим
 * таймером замість завершених.
 */
function parseStrongDurationSec(raw: string): number {
  const clock = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*$/.exec(raw);
  if (clock) {
    const [, h, m, s] = clock;
    return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
  }
  const match = /^\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?\s*$/.exec(raw);
  if (!match) return 0;
  const [, h, m, s] = match;
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

function normalizeWeightUnit(raw: string): StrongWeightUnit {
  const unit = raw.trim().toLowerCase();
  if (unit === "kg" || unit === "kilogram" || unit === "kilograms") return "kg";
  if (
    unit === "lb" ||
    unit === "lbs" ||
    unit === "pound" ||
    unit === "pounds"
  ) {
    return "lb";
  }
  throw new StrongImportError("Strong weight CSV has unknown weight unit");
}

function weightToKg(value: number, unit: StrongWeightUnit): number {
  return unit === "lb" ? value * LB_TO_KG : value;
}

function itemType(sets: readonly StrongImportSet[]): StrongImportItemType {
  if (sets.some((set) => set.distanceM > 0)) return "distance";
  if (
    sets.some((set) => set.seconds > 0) &&
    sets.every((set) => set.weightKg === 0)
  ) {
    return "time";
  }
  return "strength";
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Тип виміру імпортованої вправи (спека типу виміру): з даних, а не з
 * вибору людини, тож памʼять типу імпорт не пише. Є метри — дистанція (з
 * вагою чи з часом); є секунди — час (з вагою чи без); інакше вага ×
 * повтори, а без ваги — дефолт каталогу, якщо він «лише повтори».
 */
export function strongItemMeasure(
  sets: readonly StrongImportSet[],
  exercise: FizrukData.RawExerciseDef,
): ExerciseMeasure {
  const anyWeight = sets.some((set) => set.weightKg > 0);
  if (sets.some((set) => set.distanceM > 0)) {
    return anyWeight ? "weight_distance" : "distance_time";
  }
  if (sets.some((set) => set.seconds > 0)) {
    return anyWeight ? "weight_time" : "time";
  }
  if (anyWeight) return "weight_reps";
  return catalogMeasure(exercise) === "reps" ? "reps" : "weight_reps";
}

function toSnapshotItem(
  idNamespace: string,
  strongDate: string,
  item: StrongImportItem,
  exercise: FizrukData.RawExerciseDef,
): FizrukItemSnapshot {
  // Секунди й метри — на кожен підхід (рішення Р-1); суми на вправі —
  // дзеркало для старих читачів (`withMeasureMirror`). Детерміновані id
  // означають, що повторний імпорт того самого CSV переписує старий запис
  // (сума на вправі, підходи без секунд) у нову форму.
  const measure = strongItemMeasure(item.sets, exercise);
  const sets = item.sets.map((set): FizrukSetSnapshot => ({
    weightKg: set.weightKg,
    reps: set.reps,
    ...(set.seconds > 0 ? { durationSec: Math.round(set.seconds) } : {}),
    // Уже цілі метри: перерахунок з обраної одиниці округлює на парсингу.
    ...(set.distanceM > 0 ? { distanceM: set.distanceM } : {}),
    ...(set.rpe != null ? { rpe: set.rpe } : {}),
    ...(set.setType ? { setType: set.setType } : {}),
  }));
  const mirrored = withMeasureMirror({
    measure,
    type: measureToItemType(measure),
    sets: sets as WorkoutSet[],
  });
  const snapshot: FizrukItemSnapshot = {
    id: itemId(idNamespace, strongDate, item.strongName),
    exerciseId: exercise.id,
    nameUk: exercise.name?.uk || exercise.name?.en || exercise.id,
    primaryGroup: exercise.primaryGroup,
    musclesPrimary: exercise.muscles?.primary ?? [],
    musclesSecondary: exercise.muscles?.secondary ?? [],
    measure,
    type: mirrored.type ?? item.type,
    sets,
    ...(mirrored.durationSec ? { durationSec: mirrored.durationSec } : {}),
    ...(mirrored.distanceM ? { distanceM: mirrored.distanceM } : {}),
  };
  return snapshot;
}

function mergeMeasurements(
  current: readonly FizrukMeasurementSnapshot[],
  imported: readonly FizrukMeasurementSnapshot[],
): FizrukMeasurementSnapshot[] {
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  for (const entry of imported) {
    // Рядок, імпортований ще зі старим 32-бітним хешем id, має той самий `at`
    // (id і `at` походять з одного рядка CSV): без цього повторний імпорт
    // плодив би дубль. Ручні записи (інший префікс id) не чіпаємо.
    for (const [id, existing] of byId) {
      if (id.startsWith("strong_m_") && existing.at === entry.at) {
        byId.delete(id);
      }
    }
    byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * AI-DANGER: рядки Strong-імпорту дістають ДЕТЕРМІНОВАНИЙ id — саме так
 * повторний імпорт того самого CSV оновлює наявні рядки замість того, щоб
 * плодити дублі. Ціна детермінізму — простір id мусить бути ПРИВ'ЯЗАНИЙ ДО
 * КОРИСТУВАЧА, і до 2026-09-02 він таким не був: хеш брався лише з дати
 * (`strong_w_<hash(дата)>`), тож двоє людей, які імпортували тренування за
 * один і той самий день, отримували ОДИН id.
 *
 * Наслідок був мовчазний і тому найгірший з можливих. `id` у
 * `fizruk_workouts`, `fizruk_workout_items` і `fizruk_measurements` —
 * ГЛОБАЛЬНИЙ первинний ключ (`029_fizruk_tables.sql`, TEXT після `096`), а
 * не складений із `user_id`. Тому сервер (`modules/sync/fizruk/applySync.ts`)
 * бачив чужий рядок і коректно відбивав запис як `fk_violation` — але
 * відповідав при цьому `200 OK` з `{"accepted":0}`. Локальний SQLite запис
 * уже прийняв, UI показував дані як збережені, і людина дізнавалась про
 * втрату лише відкривши інший пристрій із порожньою історією.
 *
 * `idNamespace` — це `useLocalUserId()`, тобто той самий id, під яким рядок
 * лягає в локальну партицію і поїде в `user_id` на сервер. Тримай їх одним
 * значенням: id, порахований під одним неймспейсом, а записаний під іншим,
 * повертає рівно той баг, який цей коментар описує.
 */
function workoutId(idNamespace: string, strongDate: string): string {
  return `strong_w_${stableHash(`${idNamespace}|${strongDate}`)}`;
}

function itemId(
  idNamespace: string,
  strongDate: string,
  strongName: string,
): string {
  return `strong_i_${stableHash(`${idNamespace}|${strongDate}|${strongName}`)}`;
}

function measurementId(idNamespace: string, strongDate: string): string {
  return `strong_m_${stableHash(`${idNamespace}|${strongDate}`)}`;
}

/**
 * 64 біти (перші 16 hex SHA-256) замість 32-бітного FNV-1a: на глобальному PK
 * сервера 32 біти дають колізії між акаунтами при ~65k рядків (аудит data-01).
 * Хеш детермінований, тож повторний імпорт того самого файлу дає ті самі id.
 *
 * AI-CONTEXT: id, пораховані старим FNV (`strong_w_<base36>`), лишились у вже
 * імпортованих даних. Повторний імпорт замінює такі тренування за
 * `startedAt` (`buildStrongImportState`), а заміри — за `at`
 * (`mergeMeasurements`), тож дублів через зміну хешу не виходить.
 */
function stableHash(value: string): string {
  return sha256Hex(value).slice(0, 16);
}
