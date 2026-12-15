import { safeReadLS } from "@shared/lib/storage/storage";
import {
  isFizrukDualWriteRegistered,
  triggerFizrukDualWrite,
} from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractCustomExerciseSnapshots,
  extractDailyLogSnapshots,
  extractInjurySnapshots,
  extractWorkoutSnapshots,
  extractWorkoutTemplateSnapshots,
  peekFizrukDualWriteState,
  type FizrukDailyLogEntryLike,
} from "../../../../modules/fizruk/lib/fizrukDualWriteState";
import {
  getCachedFizrukSqliteState,
  type CachedInjury,
  type CachedWorkoutTemplate,
} from "../../../../modules/fizruk/lib/sqliteReader";
import type {
  FizrukData,
  MeasurementEntry,
  Workout as DomainWorkout,
} from "@sergeant/fizruk-domain";
import type { Workout } from "../types";

const WORKOUTS_KEY = "fizruk_workouts_v1";

export function readWorkouts(): Workout[] {
  const parsed = safeReadLS<unknown>(WORKOUTS_KEY, null);
  if (Array.isArray(parsed)) return parsed as Workout[];
  if (
    parsed &&
    typeof parsed === "object" &&
    "workouts" in parsed &&
    Array.isArray((parsed as { workouts: unknown }).workouts)
  ) {
    return (parsed as { workouts: Workout[] }).workouts;
  }
  return [];
}

/**
 * Список тренувань, який чат щойно віддав у чергу dual-write, і знімок кешу,
 * поверх якого його записано.
 *
 * AI-DANGER: `executeActions` виконує sync-дії ходу підряд в одному тіку, а
 * warm-кеш Фізрука оновлюється лише після асинхронного apply черги (на
 * відміну від Їжі, батч на неї не чекає, data-22). Без цієї накладки виклик
 * N+1 читав кеш без запису виклику N: «присідання 100×5 і жим 80×8» без
 * активного тренування заводили два тренування, другий `start_workout` не
 * бачив першого, а `finish_workout` після `log_set` не знаходив тренування
 * (`workouts.batch.test.ts`). Накладка живе, доки кеш не оновився (новий
 * обʼєкт кешу вже з нашим записом) і доки черга не дійшла до кінця з будь-яким
 * результатом. Друге важливе: запуск, що вийшов зі `skipped` (немає SQLite чи
 * userId) або з помилкою, кеш не оновлює, і без цієї умови чат до кінця сесії
 * бачив би тренування, якого немає ніде.
 */
// ponytail: накладка лише на зріз workouts і лише для чату; оновлення кешу від
// чужого запуску до нашого apply її скине. Якщо стане тісно, `executeActions`
// має чекати чергу Фізрука, як чекає Їжу (потрібен idle-API у sqliteWriter).
let chatWritten: {
  readonly workouts: DomainWorkout[];
  readonly over: ReturnType<typeof getCachedFizrukSqliteState>;
  readonly notifies: number;
} | null = null;

/**
 * Скільки разів гейт читання Фізрука сповістив про оновлення. Гейт мовчить,
 * поки в черзі dual-write відкрите бодай одне вікно запису, тож зміна числа
 * після нашого запису означає, що черга дійшла до кінця, хоч би чим
 * закінчився запуск (`createSqliteReadGate`, лічильник
 * `__sergeantSqliteRefreshCounts`).
 */
function fizrukQueueNotifies(): number {
  const counts = (
    globalThis as { __sergeantSqliteRefreshCounts?: Record<string, number> }
  ).__sergeantSqliteRefreshCounts;
  return counts?.["fizruk"] ?? 0;
}

/**
 * Read the canonical workout list from the SQLite warm-cache.
 * `fizruk_workouts_v1` is tombstoned (#057f-tombstone) — `useWorkouts` reads
 * this cache, so chat-action mutators must too (the LS key is drained on boot
 * and read by nobody).
 */
export function readFizrukWorkouts(): DomainWorkout[] {
  const cache = getCachedFizrukSqliteState();
  if (
    chatWritten?.over === cache &&
    chatWritten.notifies === fizrukQueueNotifies()
  ) {
    return chatWritten.workouts;
  }
  chatWritten = null;
  return cache.refreshedAt === null ? [] : cache.workouts;
}

function rememberChatWorkouts(workouts: DomainWorkout[]): void {
  if (!isFizrukDualWriteRegistered()) return;
  chatWritten = {
    workouts,
    over: getCachedFizrukSqliteState(),
    notifies: fizrukQueueNotifies(),
  };
}

/**
 * Persist the workout list through the dual-write pipeline — mirror of
 * `useWorkouts.persist`. Fire-and-forget; a no-op pre-auth. `prev` теж із
 * накладки: черга послідовна, тож запуск застосовується поверх попереднього
 * запису чату, і diff несе лише свою зміну.
 */
export function persistFizrukWorkouts(workouts: DomainWorkout[]): void {
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(
      {
        ...prevDualWrite,
        workouts: extractWorkoutSnapshots(readFizrukWorkouts()),
      },
      { ...prevDualWrite, workouts: extractWorkoutSnapshots(workouts) },
    );
    rememberChatWorkouts(workouts);
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/**
 * Undo щойно створеного chat-екшеном тренування. `prev` будується як
 * «кеш + це тренування» з тієї ж причини, що в `deleteFizrukDailyLogEntry`:
 * кеш у момент undo ще може не знати про запис, і diff не емітив би delete.
 */
export function deleteFizrukWorkout(workout: DomainWorkout): void {
  const cached = peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  const current = readFizrukWorkouts();
  const withWorkout = current.some((w) => w.id === workout.id)
    ? current
    : [workout, ...current];
  const without = current.filter((w) => w.id !== workout.id);
  try {
    triggerFizrukDualWrite(
      { ...cached, workouts: extractWorkoutSnapshots(withWorkout) },
      { ...cached, workouts: extractWorkoutSnapshots(without) },
    );
    rememberChatWorkouts(without);
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/**
 * Записати нові користувацькі вправи тим самим шляхом, що й UI
 * (`useExerciseCatalog.addExercise` → `triggerFizrukDualWrite` зі зрізом
 * `customExercises`). Мусить іти ДО `persistFizrukWorkouts` у тому ж
 * екзекуторі: черга dual-write послідовна, тож вправа стає в outbox раніше за
 * item, що на неї посилається (data-11). Нові вправи йдуть першими, дублі за
 * id замінюються — як у `addExercise`. Fire-and-forget; a no-op pre-auth.
 */
export function persistFizrukCustomExercises(
  exercises: readonly FizrukData.RawExerciseDef[],
): void {
  if (exercises.length === 0) return;
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  const addedIds = new Set(exercises.map((ex) => ex.id));
  try {
    triggerFizrukDualWrite(prevDualWrite, {
      ...prevDualWrite,
      customExercises: [
        ...extractCustomExerciseSnapshots(
          exercises.map((ex) => ({ ...ex, _custom: true })),
        ),
        ...prevDualWrite.customExercises.filter((ex) => !addedIds.has(ex.id)),
      ],
    });
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/**
 * Read the canonical daily-log list from the SQLite warm-cache — the same
 * source `useDailyLog` renders from.
 *
 * AI-DANGER: до 2026-09-16 читалось із LS-ключа `fizruk_daily_log_v1`, який
 * UI не читає з DCRUD-007 (журнал живе в `fizruk_daily_log`, ключ у вебі
 * ніхто не пише). Chat-екшени будували `next = [entry, ...LS]` — тобто без
 * жодного реального запису — і віддавали це в dual-write проти `prev` з
 * кешу: diff емітив `daily-log-delete` на КОЖЕН запис журналу, який кеш
 * знав. Один «запиши сон 8 годин» у чаті стирав увесь журнал тіла
 * (`wellbeing.cacheJournal.test.ts`). Тому джерело для читання тут — той
 * самий кеш, що й для `prev`, і тільки він.
 */
export function readFizrukDailyLog(): FizrukDailyLogEntryLike[] {
  const cache = getCachedFizrukSqliteState();
  return cache.refreshedAt === null ? [] : cache.dailyLog;
}

/** Заміри з того самого SQLite-кешу, що читає Фізрук (холодний кеш = `[]`). */
export function readFizrukMeasurements(): MeasurementEntry[] {
  const cache = getCachedFizrukSqliteState();
  return cache.refreshedAt === null ? [] : cache.measurements;
}

/**
 * Persist the daily-log list through the dual-write pipeline — mirror of
 * `useDailyLog.persist`, minus the intent ref: chat-екшени пишуть один раз
 * і не ланцюжать «видалити → повернути» одного id, тож prev із кешу тут
 * достатній (diff чіпає лише id, що є в prev або next). Fire-and-forget;
 * a no-op pre-auth.
 */
export function persistFizrukDailyLog(
  entries: FizrukDailyLogEntryLike[],
): void {
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(prevDualWrite, {
      ...prevDualWrite,
      dailyLog: extractDailyLogSnapshots(entries),
    });
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/**
 * Undo для щойно записаного chat-екшеном запису журналу. Кеш у момент undo
 * ще може не знати про запис (refresh іде після apply), тому prev будується
 * як «кеш + цей запис», а не як сирий кеш — інакше diff бачив би два
 * однакові списки й undo мовчки не робив нічого.
 */
export function deleteFizrukDailyLogEntry(
  entry: FizrukDailyLogEntryLike & { id: string },
): void {
  const cached = peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  const current = readFizrukDailyLog();
  const withEntry = current.some((e) => e.id === entry.id)
    ? current
    : [entry, ...current];
  try {
    triggerFizrukDualWrite(
      { ...cached, dailyLog: extractDailyLogSnapshots(withEntry) },
      {
        ...cached,
        dailyLog: extractDailyLogSnapshots(
          current.filter((e) => e.id !== entry.id),
        ),
      },
    );
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/** Шаблони з того самого SQLite-кешу, що читає Фізрук (холодний кеш = `[]`). */
export function readFizrukTemplates(): CachedWorkoutTemplate[] {
  const cache = getCachedFizrukSqliteState();
  return cache.refreshedAt === null ? [] : cache.workoutTemplates;
}

/** Позначки травм (разом зі знятими) з SQLite-кешу; холодний кеш = `[]`. */
export function readFizrukInjuries(): CachedInjury[] {
  const cache = getCachedFizrukSqliteState();
  return cache.refreshedAt === null ? [] : cache.injuries;
}

/**
 * Записати список шаблонів тим самим шляхом, що `useWorkoutTemplates.persist`
 * (зріз `workoutTemplates`). Fire-and-forget; a no-op pre-auth.
 */
export function persistFizrukTemplates(
  templates: readonly CachedWorkoutTemplate[],
): void {
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(prevDualWrite, {
      ...prevDualWrite,
      workoutTemplates: extractWorkoutTemplateSnapshots(templates),
    });
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}

/**
 * Записати позначки травм тим самим шляхом, що `useInjuries.persist` (зріз
 * `injuries`). Fire-and-forget; a no-op pre-auth.
 */
export function persistFizrukInjuries(rows: readonly CachedInjury[]): void {
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(prevDualWrite, {
      ...prevDualWrite,
      injuries: extractInjurySnapshots(rows),
    });
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}
