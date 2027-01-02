/**
 * Status: Active
 *
 * Запис тренування, розпізнаного зі скрінів у чаті (спека
 * `docs/work/specs/hubchat-attachments.md` § Тренування, PR-3). Той самий
 * шлях, що `log_workout` (`logWorkout.ts`): проведене тренування заднім
 * числом, підходи зараховані (`done: true`), тренування одразу завершене й
 * не стає активним. Відмінність у тому, що кожен підхід несе власні вагу,
 * повтори, тип і RPE, а вправу вже зіставила модель або людина в аркуші.
 *
 * Дублі: за ту саму дату вже є тренування з тією самою вправою. Картка
 * питає «доповнити наявне» (додаються лише вправи, яких у ньому ще немає),
 * «записати окремо» або «не записувати».
 */
import { deviceDayKey, type AttachmentWorkout } from "@sergeant/shared";
import {
  FizrukData,
  type Workout,
  type WorkoutItem,
  type WorkoutSet,
} from "@sergeant/fizruk-domain";
import {
  resolveExerciseMeasure,
  withMeasureMirror,
} from "@sergeant/fizruk-domain/domain";
import { currentExerciseMeasurePrefs } from "@fizruk/lib/exerciseMeasurePrefsCache";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import {
  buildWorkoutItemFromExercise,
  CREATE_ATTACHMENT_EXERCISE,
  createChatExerciseResolver,
  type ChatExerciseResolver,
} from "./exerciseResolve";
import { measureForChatSet, type ChatSetValues } from "./setMeasure";
import {
  persistFizrukCustomExercises,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { deviceWallClockTs, withMeasure } from "./workouts";
import { rememberExerciseAliases } from "./attachmentExerciseAliases";

type RawExerciseDef = FizrukData.RawExerciseDef;
type AttachmentExercise = AttachmentWorkout["exercises"][number];
type AttachmentSet = AttachmentExercise["sets"][number];

/** Нижче цієї впевненості зіставлення вправа позначена «перевір». */
export const EXERCISE_MATCH_OK = 0.7;
const DEFAULT_DURATION_MS = 60 * 60_000;

export class AttachmentWorkoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentWorkoutError";
  }
}

/** Вправа потребує погляду людини: модель не знайшла її або не певна. */
export function needsExerciseReview(ex: AttachmentExercise): boolean {
  return ex.matchConfidence < EXERCISE_MATCH_OK;
}

/** Каталог вправ: власні з кешу SQLite + вбудований, як у `exerciseResolve`. */
export function attachmentExercisePool(): RawExerciseDef[] {
  const cache = getCachedFizrukSqliteState();
  const custom = cache.refreshedAt === null ? [] : cache.customExercises;
  return FizrukData.mergeExerciseCatalog(custom, FizrukData.EXERCISES);
}

/** Вправа запису: `catalogId` моделі чи людини, інакше резолвер за назвою. */
export function resolveExercise(
  ex: Pick<AttachmentExercise, "catalogId" | "nameSource">,
  pool: readonly RawExerciseDef[],
  resolver: ChatExerciseResolver,
): RawExerciseDef {
  if (ex.catalogId === CREATE_ATTACHMENT_EXERCISE) {
    return resolver.createCustom(ex.nameSource);
  }
  const byId = ex.catalogId ? pool.find((d) => d.id === ex.catalogId) : null;
  return byId ?? resolver.resolve(ex.nameSource);
}

function setValues(s: AttachmentSet): ChatSetValues {
  return {
    weightKg: s.weight ?? 0,
    reps: s.reps ?? 0,
    durationSec: s.durationSec ?? 0,
    distanceM: s.distanceM ?? 0,
  };
}

function toWorkoutSet(s: AttachmentSet): WorkoutSet {
  const set: WorkoutSet = {
    weightKg: s.weight ?? 0,
    reps: s.reps ?? 0,
    done: true,
  };
  if (s.durationSec) set.durationSec = s.durationSec;
  if (s.distanceM) set.distanceM = s.distanceM;
  if (s.rpe != null) set["rpe"] = s.rpe;
  if (s.setType) set.setType = s.setType;
  return set;
}

function buildItem(
  def: RawExerciseDef,
  sets: readonly AttachmentSet[],
  index: number,
): WorkoutItem {
  const first = sets.find(
    (s) => s.weight || s.reps || s.durationSec || s.distanceM,
  );
  const measure = measureForChatSet(
    resolveExerciseMeasure(def, currentExerciseMeasurePrefs()),
    first ? setValues(first) : setValues(sets[0] ?? ({} as AttachmentSet)),
  );
  const item = buildWorkoutItemFromExercise(
    def,
    `i_${Date.now().toString(36)}_${index}_${crypto.randomUUID()}`,
    sets.map(toWorkoutSet),
  );
  return withMeasureMirror(withMeasure(item, measure)) as WorkoutItem;
}

/**
 * Початок тренування. Час видно на екрані: беремо його. Ні, а дата
 * сьогоднішня: зараз мінус тривалість, але не раніше опівночі. Минула дата без часу: полудень
 * (як `log_workout`), у картці його можна поправити.
 */
export function attachmentWorkoutSpan(
  w: Pick<AttachmentWorkout, "date" | "startTime" | "durationSec">,
  now: number = Date.now(),
): { day: string; startTs: number; endTs: number } {
  const today = deviceDayKey(now);
  const day = w.date ?? today;
  if (day > today) {
    throw new AttachmentWorkoutError("Дата тренування в майбутньому.");
  }
  const durationMs = w.durationSec ? w.durationSec * 1000 : DEFAULT_DURATION_MS;
  let startTs: number;
  if (w.startTime) startTs = deviceWallClockTs(day, w.startTime);
  // Не раніше опівночі: о 00:20 «зараз мінус година» лягло б на вчора.
  else if (day === today) {
    startTs = Math.max(now - durationMs, deviceWallClockTs(day, "00:00"));
  } else startTs = deviceWallClockTs(day, "12:00");
  if (!Number.isFinite(startTs)) {
    throw new AttachmentWorkoutError("Некоректна дата або час тренування.");
  }
  return { day, startTs, endTs: startTs + durationMs };
}

export interface AttachmentDuplicate {
  workoutId: string;
  startedAt: string;
  /** Скільки вправ розпізнаного тренування вже є в наявному. */
  overlap: number;
}

/** Тренування за ту саму дату з хоч однією спільною вправою. */
export function findAttachmentWorkoutDuplicate(
  w: AttachmentWorkout,
  now: number = Date.now(),
): AttachmentDuplicate | null {
  let day: string;
  try {
    day = attachmentWorkoutSpan(w, now).day;
  } catch {
    return null;
  }
  const ids = new Set(
    w.exercises.map((e) => e.catalogId).filter((id): id is string => !!id),
  );
  const names = new Set(w.exercises.map((e) => e.nameSource.toLowerCase()));
  let best: AttachmentDuplicate | null = null;
  for (const existing of readFizrukWorkouts()) {
    if (
      existing["planned"] ||
      deviceDayKey(new Date(existing.startedAt)) !== day
    ) {
      continue;
    }
    const overlap = (existing.items ?? []).filter(
      (it) =>
        ids.has(it.exerciseId) || names.has((it.nameUk ?? "").toLowerCase()),
    ).length;
    if (overlap > 0 && (!best || overlap > best.overlap)) {
      best = { workoutId: existing.id, startedAt: existing.startedAt, overlap };
    }
  }
  return best;
}

export type AttachmentWriteMode = "new" | "merge";

export interface AttachmentWorkoutResult {
  workoutId: string;
  exercises: number;
  sets: number;
}

export type AttachmentAliasPair = { nameSource: string; exerciseId: string };

/**
 * Тренування з розпізнаного, ще не збережене. Нові власні вправи
 * накопичуються в `resolver.created`, пари «назва → вправа» в
 * `aliasPairs`: зберігає їх викликач, один раз на пачку.
 */
export function buildAttachmentWorkout(
  w: AttachmentWorkout,
  pool: readonly RawExerciseDef[],
  resolver: ChatExerciseResolver,
  aliasPairs: AttachmentAliasPair[],
  now: number = Date.now(),
): Workout {
  const withSets = w.exercises.filter((e) => e.sets.length > 0);
  if (withSets.length === 0) {
    throw new AttachmentWorkoutError("У тренуванні немає жодного підходу.");
  }
  const { startTs, endTs } = attachmentWorkoutSpan(w, now);
  // Та сама вправа двічі (скріни з перекриттям, суперсет): один item.
  const setsByDef = new Map<
    string,
    { def: RawExerciseDef; sets: AttachmentSet[] }
  >();
  for (const ex of withSets) {
    const def = resolveExercise(ex, pool, resolver);
    aliasPairs.push({ nameSource: ex.nameSource, exerciseId: def.id });
    const slot = setsByDef.get(def.id);
    if (slot) slot.sets.push(...ex.sets);
    else setsByDef.set(def.id, { def, sets: [...ex.sets] });
  }
  const items: WorkoutItem[] = [];
  let index = 0;
  for (const { def, sets } of setsByDef.values()) {
    items.push(buildItem(def, sets, index++));
  }
  return {
    id: `w_${Date.now().toString(36)}_${crypto.randomUUID()}`,
    startedAt: new Date(startTs).toISOString(),
    endedAt: new Date(endTs).toISOString(),
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    planned: false,
  };
}

export function recordAttachmentWorkout(
  w: AttachmentWorkout,
  mode: AttachmentWriteMode = "new",
  now: number = Date.now(),
): AttachmentWorkoutResult {
  const pool = attachmentExercisePool();
  const resolver = createChatExerciseResolver();
  const aliasPairs: AttachmentAliasPair[] = [];
  const workout = buildAttachmentWorkout(w, pool, resolver, aliasPairs, now);
  const items = workout.items;

  const all = readFizrukWorkouts();
  if (mode === "merge") {
    const dup = findAttachmentWorkoutDuplicate(w, now);
    const target = dup ? all.find((x) => x.id === dup.workoutId) : null;
    if (!target)
      throw new AttachmentWorkoutError("Наявне тренування не знайдено.");
    const have = new Set((target.items ?? []).map((it) => it.exerciseId));
    const added = items.filter((it) => !have.has(it.exerciseId));
    persistFizrukCustomExercises(resolver.created);
    rememberExerciseAliases(aliasPairs);
    persistFizrukWorkouts(
      all.map((x) =>
        x.id === target.id
          ? { ...x, items: [...(x.items ?? []), ...added] }
          : x,
      ),
    );
    return {
      workoutId: target.id,
      exercises: added.length,
      sets: added.reduce((n, it) => n + (it.sets?.length ?? 0), 0),
    };
  }

  // Власні вправи ДО тренування: outbox отримає їх раніше за items (FK).
  persistFizrukCustomExercises(resolver.created);
  rememberExerciseAliases(aliasPairs);
  persistFizrukWorkouts([workout, ...all]);
  return {
    workoutId: workout.id,
    exercises: items.length,
    sets: items.reduce((n, it) => n + (it.sets?.length ?? 0), 0),
  };
}
