import { safeReadStringLS, safeRemoveLS } from "@shared/lib/storage/storage";
import { lsSet } from "../../hubChatUtils";
import { currentExerciseMeasurePrefs } from "@fizruk/lib/exerciseMeasurePrefsCache";
import { formatMeasureSets } from "@fizruk/lib/measureFormat";
import { findActiveWorkout } from "@fizruk/lib/findActiveWorkout";
import {
  deviceDayKey,
  formatNumberUk,
  pluralExercises,
} from "@sergeant/shared";
import {
  deleteFizrukWorkout,
  readFizrukWorkouts,
  persistFizrukWorkouts,
  persistFizrukCustomExercises,
} from "./shared";
import {
  buildWorkoutItemFromExercise,
  createChatExerciseResolver,
} from "./exerciseResolve";
import { startWorkoutFromProgramDay } from "./chatPrograms";
import { startWorkoutFromTemplate } from "./workoutTemplates";
import {
  buildChatSets,
  chatSetCount,
  measureForChatSet,
  measureForPlan,
  parseChatSetValues,
  planExistingItem,
  type ChatSetValues,
} from "./setMeasure";
import {
  buildPlannedSets,
  type Workout,
  type WorkoutItem,
  type WorkoutSet,
} from "@sergeant/fizruk-domain";
import {
  measureCountsBy,
  measureFields,
  measureToItemType,
  resolveExerciseMeasure,
  withMeasureMirror,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import type {
  PlanWorkoutAction,
  LogSetAction,
  StartWorkoutAction,
  FinishWorkoutAction,
  CopyWorkoutAction,
  ChatActionResult,
} from "../types";

// AI-CONTEXT: `fizruk_workouts_v1` is tombstoned (#057f) — `useWorkouts` reads
// the SQLite warm-cache, so these mutators read/write via `readFizrukWorkouts`/
// `persistFizrukWorkouts` (dual-write). `fizruk_active_workout_id_v1` stays on
// plain LS: it sits OUTSIDE the dual-write pipeline and `useWorkoutsOrchestrator`
// resolves it against the SQLite-backed `useWorkouts` list, so an LS scalar + a
// SQLite workout list stay consistent.
const ACTIVE_KEY = "fizruk_active_workout_id_v1";

/**
 * Мітка часу для стінного годинника ПРИСТРОЮ: день-ключ + `HH:MM`.
 *
 * AI-CONTEXT: заплановане тренування — особиста сутність (ADR-0078): день
 * і година належать годиннику пристрою, як у формі тренування модуля
 * (`Workouts.helpers.ts`, рішення власника 2026-09-29) і як у чат-виконавці
 * Рутини. До 2026-11-18 `plan_workout` брав київський годинник: на пристрої
 * поза Києвом план «на 07:00» лягав на іншу годину, а після київської
 * півночі ще й на інший день. З того ж дня на цьому годиннику і
 * `start_workout` та `copy_workout`, разом із рядками контексту
 * «[Сьогодні]» / «[Зараз] … (час пристрою)» (`hubChatContext/finance.ts`):
 * модель і виконавець бачать той самий годинник.
 *
 * `NaN` на неможливій даті (2026-02-30) чи годині (24:00): викликач віддає
 * «Некоректна дата або час», а не мовчки пише сміття.
 */
export function deviceWallClockTs(dayKey: string, hhmm: string): number {
  const [y = NaN, mo = NaN, d = NaN] = dayKey.split("-").map(Number);
  const [rawH, rawM] = hhmm.split(":");
  const hours = Number(rawH);
  const minutes = Number(rawM);
  if (![y, mo, d, hours, minutes].every((n) => Number.isFinite(n))) return NaN;
  if (hours > 23 || minutes > 59) return NaN;
  const at = new Date(y, mo - 1, d, hours, minutes, 0, 0);
  // Календарно неможлива дата перекотилась би на наступний місяць.
  if (deviceDayKey(at) !== dayKey) return NaN;
  return at.getTime();
}

/**
 * День і година з аргументів моделі (`YYYY-MM-DD`, `H:MM`). Не передано:
 * сьогодні й `fallbackTime`. Передано не в цьому форматі (`2026-8-7`,
 * `завтра`, `7pm`) чи неможливе (`2026-02-30`, `24:00`): `null`, і викликач
 * відмовляє. До 2026-12-15 такий аргумент мовчки ставав сьогоднішнім днем чи
 * поточною годиною, а результат звітував успіх.
 */
export function chatWallClock(
  date: unknown,
  time: unknown,
  fallbackTime: string,
): { readonly day: string; readonly hhmm: string; readonly ts: number } | null {
  const rawDay = String(date ?? "").trim();
  const rawTime = String(time ?? "").trim();
  if (rawDay && !/^\d{4}-\d{2}-\d{2}$/.test(rawDay)) return null;
  if (rawTime && !/^\d{1,2}:\d{2}$/.test(rawTime)) return null;
  const day = rawDay || deviceDayKey();
  const hhmm = rawTime ? rawTime.padStart(5, "0") : fallbackTime;
  const ts = deviceWallClockTs(day, hhmm);
  return Number.isFinite(ts) ? { day, hhmm, ts } : null;
}

/** Відмова {@link chatWallClock}: формат обох полів і що їх можна пропустити. */
export const BAD_WALL_CLOCK =
  "Некоректна дата або час: дата YYYY-MM-DD, час HH:MM (наприклад, 2026-12-15 і 07:30). Будь-яке з полів можна пропустити: тоді сьогодні й типовий час.";
const BAD_DATE =
  "Некоректна дата: потрібна YYYY-MM-DD (наприклад, 2026-12-15). Поле можна пропустити: тоді сьогодні.";

/** Поточна година пристрою як `HH:MM` (ADR-0078). */
function deviceNowHHMM(): string {
  const now = new Date();
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: тренування — особиста сутність, година за годинником пристрою, як у формі модуля
  const h = now.getHours();
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- те саме
  const m = now.getMinutes();
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function planWorkout(action: PlanWorkoutAction): ChatActionResult {
  const { date, time, note, exercises } = action.input || {};
  const when = chatWallClock(date, time, "09:00");
  if (!when) return BAD_WALL_CLOCK;
  const { day: targetDate, hhmm: timeStr } = when;
  const startedAt = new Date(when.ts).toISOString();
  const wid = `w_${Date.now().toString(36)}_${crypto.randomUUID()}`;
  // data-11: кожна вправа плану отримує справжній `exerciseId` (каталог або
  // нова custom-вправа) — порожній id сервер відхиляє як missing_exercise_id.
  const listed = Array.isArray(exercises)
    ? exercises.filter((ex) => ex && String(ex.name ?? "").trim())
    : [];
  // Ті самі межі, що в `log_set`: від'ємна, нечислова чи завелика вага й
  // дробові повтори не мають потрапити в план. Перевірка до запису.
  const planned: { ex: (typeof listed)[number]; values: ChatSetValues }[] = [];
  for (const ex of listed) {
    const parsed = parseChatSetValues(
      { weight_kg: ex.weight, reps: ex.reps, duration_sec: ex.seconds },
      false,
    );
    if (!parsed.ok) return `«${String(ex.name).trim()}»: ${parsed.error}`;
    planned.push({ ex, values: parsed.values });
  }
  const resolver = createChatExerciseResolver();
  const prefs = currentExerciseMeasurePrefs();
  const items: WorkoutItem[] = planned.map(({ ex, values }, i) => {
    const setsN = chatSetCount(ex.sets, 3);
    const weightKg = values.weightKg;
    const seconds = values.durationSec;
    const def = resolver.resolve(String(ex.name).trim());
    // Тип: памʼять людини → дефолт каталогу; секунди в запиті ставлять
    // тип «на час» (спека типу виміру, зріз 7). Памʼять не пишеться.
    const measure = measureForPlan(
      resolveExerciseMeasure(def, prefs),
      seconds,
      weightKg,
    );
    // logic-18 + Фз-3 (в), дефолт П-Фз3-5 (А): рядки плану несуть
    // значення плану й `done: false`: ціль, не факт; зарахованим рядок
    // стає лише після ✓ (`isSetCompleted`). Значення лише за полями
    // типу: повтори для типів із повторами, секунди для типів із часом.
    const fields = measureFields(measure);
    const sets = buildPlannedSets(setsN, fields.weight ? weightKg : 0, {
      reps: fields.reps && values.reps > 0 ? values.reps : undefined,
      durationSec: fields.time && seconds > 0 ? seconds : undefined,
    });
    return withMeasureMirror(
      withMeasure(
        buildWorkoutItemFromExercise(
          def,
          `i_${Date.now().toString(36)}_${i}_${crypto.randomUUID()}`,
          sets,
        ),
        measure,
      ),
    );
  });
  const newW: Workout = {
    id: wid,
    startedAt,
    endedAt: null,
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: note ? String(note).trim() : "",
    planned: true,
  };
  // Custom-вправи — ДО тренування: outbox отримає їх раніше за items.
  persistFizrukCustomExercises(resolver.created);
  persistFizrukWorkouts([newW, ...readFizrukWorkouts()]);
  const exCount = items.length;
  // Модель не має переказати «3×10 записано» як зроблене: значення плану —
  // ціль, рядки не зараховані до ✓ людини.
  const asked =
    Array.isArray(exercises) &&
    exercises.some((ex) => ex?.reps != null || ex?.seconds != null);
  const repsNote = asked
    ? ". Повтори й секунди записано як план: підхід зараховується, коли його відмітять виконаним"
    : "";
  return `Тренування заплановано на ${targetDate} о ${timeStr}${note ? ` ("${note}")` : ""}: ${exCount} вправ${exCount === 1 ? "а" : exCount >= 2 && exCount <= 4 ? "и" : ""} (id:${wid})${repsNote}`;
}

/** Явний тип виміру й похідний старий `type` (дзеркало ставить викликач). */
export function withMeasure(
  item: WorkoutItem,
  measure: ExerciseMeasure,
): WorkoutItem {
  return { ...item, measure, type: measureToItemType(measure) };
}

export function logSet(action: LogSetAction): ChatActionResult {
  const { exercise_name, sets } = action.input;
  const exName = String(exercise_name ?? "").trim();
  if (!exName) return "Потрібна назва вправи для підходу.";
  // Хоч одне з reps / duration_sec / distance_m (спека типу виміру, зріз 7):
  // схема цього не виражає, тож перевірка тут, до будь-якого запису.
  const parsed = parseChatSetValues(action.input);
  if (!parsed.ok) return parsed.error;
  const values = parsed.values;
  const setsN = chatSetCount(sets, 1);

  const workouts = readFizrukWorkouts();
  const activeId = safeReadStringLS(ACTIVE_KEY, null);
  const exerciseNameLower = exName.toLowerCase();

  // Той самий детектор, що й у модулі: вказівник рахується лише на
  // незавершене тренування. Застарілий вказівник (тренування завершили на
  // іншому пристрої) раніше дописував підходи в уже завершене.
  const active = findActiveWorkout(workouts, activeId);
  const targetIdx = active ? workouts.indexOf(active) : -1;

  const existingWorkout = targetIdx >= 0 ? workouts[targetIdx] : undefined;
  let created = false;
  let workout: Workout;
  if (existingWorkout) {
    workout = { ...existingWorkout, items: [...existingWorkout.items] };
  } else {
    created = true;
    workout = {
      id: `w_${Date.now().toString(36)}_${crypto.randomUUID()}`,
      startedAt: new Date().toISOString(),
      endedAt: null,
      items: [],
      groups: [],
      warmup: null,
      cooldown: null,
      note: "",
      planned: false,
    };
  }

  // data-11: item мусить нести справжній `exerciseId` (каталог або custom).
  const resolver = createChatExerciseResolver();
  let resolved: ReturnType<typeof resolver.resolve> | null = null;
  let itemIdx = workout.items.findIndex(
    (it) => it.nameUk.trim().toLowerCase() === exerciseNameLower,
  );
  if (itemIdx < 0) {
    // Назву в тренуванні не знайшли — шукаємо ту саму вправу за id: людина
    // могла сказати «присідання», а в тренуванні вона «Присідання зі штангою».
    resolved = resolver.resolve(exName);
    const resolvedId = resolved.id;
    itemIdx = workout.items.findIndex((it) => it.exerciseId === resolvedId);
  }
  const existingItem = itemIdx >= 0 ? workout.items[itemIdx] : undefined;
  let measure: ExerciseMeasure;
  let newSets: WorkoutSet[];
  if (existingItem) {
    const plan = planExistingItem(existingItem, existingItem.nameUk, values);
    if (!plan.ok) return plan.error;
    measure = plan.measure;
    newSets = buildChatSets(measure, values, setsN);
    const base: WorkoutItem = plan.patch
      ? { ...existingItem, ...plan.patch }
      : existingItem;
    const next: WorkoutItem = {
      ...base,
      // Item зі старого чат-запису міг мати порожній id — лагодимо тут.
      exerciseId:
        existingItem.exerciseId || (resolved ?? resolver.resolve(exName)).id,
      sets: [...(base.sets ?? []), ...newSets],
    };
    workout.items[itemIdx] = withMeasureMirror(next);
  } else {
    const def = resolved ?? resolver.resolve(exName);
    // Тип нової вправи: памʼять людини → дефолт каталогу, а якщо дані його
    // не вміщують — тип із даних. Памʼять чат не пише.
    measure = measureForChatSet(
      resolveExerciseMeasure(def, currentExerciseMeasurePrefs()),
      values,
    );
    newSets = buildChatSets(measure, values, setsN);
    workout.items.push(
      withMeasureMirror(
        withMeasure(
          buildWorkoutItemFromExercise(
            def,
            `i_${Date.now().toString(36)}_${crypto.randomUUID()}`,
            newSets,
          ),
          measure,
        ),
      ),
    );
  }

  let nextWorkouts: Workout[];
  if (created) {
    nextWorkouts = [workout, ...workouts];
    lsSet(ACTIVE_KEY, workout.id);
  } else {
    nextWorkouts = workouts.slice();
    nextWorkouts[targetIdx] = workout;
  }
  // Custom-вправа — ДО тренування: outbox отримає її раніше за item.
  persistFizrukCustomExercises(resolver.created);
  persistFizrukWorkouts(nextWorkouts);

  const setsLabel =
    setsN === 1 ? "1 підхід" : `${setsN} підходи${setsN >= 5 ? "в" : ""}`;
  const prefix = created ? "Нове тренування розпочато. " : "";
  if (measureCountsBy(measure) !== "reps") {
    // «3 × 30 с», «400 м», «2 × 40 м · 24 кг» — формат підсумку сесії.
    const summary = formatMeasureSets({
      measure,
      type: measureToItemType(measure),
      sets: newSets,
    });
    return `${prefix}Додано ${setsLabel} "${exName}": ${summary}`;
  }
  const shownWeight = measureFields(measure).weight ? values.weightKg : 0;
  const weightLabel =
    shownWeight > 0 ? `${formatNumberUk(shownWeight)} кг × ` : "";
  return `${prefix}Додано ${setsLabel} "${exName}": ${weightLabel}${values.reps} повторень`;
}

export function startWorkout(action: StartWorkoutAction): ChatActionResult {
  if (action.input?.template_id) return startWorkoutFromTemplate(action);
  if (action.input?.program_day === true) {
    return startWorkoutFromProgramDay(action);
  }
  const { note, date, time } = action.input || {};
  const when = chatWallClock(date, time, deviceNowHHMM());
  if (!when) return BAD_WALL_CLOCK;
  const timeStr = when.hhmm;
  const startedAt = new Date(when.ts).toISOString();
  const existingActiveId = safeReadStringLS(ACTIVE_KEY, null);
  const workouts = readFizrukWorkouts();
  if (
    existingActiveId &&
    workouts.some((w) => w.id === existingActiveId && !w.endedAt)
  ) {
    return `Вже є активне тренування (id:${existingActiveId}). Спочатку заверши його (finish_workout).`;
  }
  const wid = `w_${Date.now().toString(36)}_${crypto.randomUUID()}`;
  const newW: Workout = {
    id: wid,
    startedAt,
    endedAt: null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: note ? String(note).trim() : "",
    planned: false,
  };
  persistFizrukWorkouts([newW, ...workouts]);
  lsSet(ACTIVE_KEY, wid);
  return `Тренування розпочато о ${timeStr}${note ? ` ("${String(note).trim()}")` : ""} (id:${wid})`;
}

export function finishWorkout(action: FinishWorkoutAction): ChatActionResult {
  const { workout_id } = action.input || {};
  const activeId = safeReadStringLS(ACTIVE_KEY, null);
  const workouts = readFizrukWorkouts();
  const targetId =
    (workout_id && String(workout_id).trim()) ||
    activeId ||
    workouts.find((w) => !w.endedAt)?.id ||
    "";
  if (!targetId) return "Немає активного тренування для завершення.";
  const idx = workouts.findIndex((w) => w.id === targetId);
  const target = idx >= 0 ? workouts[idx] : undefined;
  if (!target) return `Тренування не знайдено (id:${targetId}).`;
  if (target.endedAt) {
    if (activeId === targetId) safeRemoveLS(ACTIVE_KEY);
    return `Тренування вже завершено (id:${targetId}).`;
  }
  const finished: Workout = { ...target, endedAt: new Date().toISOString() };
  const nextWorkouts = workouts.slice();
  nextWorkouts[idx] = finished;
  persistFizrukWorkouts(nextWorkouts);
  if (activeId === targetId) safeRemoveLS(ACTIVE_KEY);
  const setsCount = finished.items.reduce(
    (acc, it) => acc + (Array.isArray(it.sets) ? it.sets.length : 0),
    0,
  );
  return `Тренування завершено (id:${targetId}), підходів: ${setsCount}`;
}

export function copyWorkout(action: CopyWorkoutAction): ChatActionResult {
  const { source_workout_id, date } = action.input || {};
  const workouts = readFizrukWorkouts();
  let source: Workout | undefined;
  if (source_workout_id) {
    source = workouts.find((w) => w.id === source_workout_id);
    if (!source) return `Тренування не знайдено (id:${source_workout_id}).`;
  } else {
    source = workouts
      .filter((w) => w.endedAt)
      .sort(
        (a, b) =>
          new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
      )[0];
    if (!source) return "Немає завершених тренувань для копіювання.";
  }
  const when = chatWallClock(date, null, deviceNowHHMM());
  if (!when) return BAD_DATE;
  const { day: targetDate, ts: copyStartedAtTs } = when;
  const wid = `w_${Date.now().toString(36)}_${crypto.randomUUID()}`;
  // Item зі старого чат-запису міг лишитись із порожнім `exerciseId` —
  // не переносимо його далі, а резолвимо за назвою (data-11).
  const resolver = createChatExerciseResolver();
  const copiedItems: WorkoutItem[] = source.items.map((item, i) => ({
    ...item,
    exerciseId: item.exerciseId || resolver.resolve(item.nameUk).id,
    id: `i_${Date.now().toString(36)}_${i}_${crypto.randomUUID()}`,
    sets: (item.sets ?? []).map((s) => ({ ...s })),
  }));
  const newW: Workout = {
    id: wid,
    startedAt: new Date(copyStartedAtTs).toISOString(),
    endedAt: null,
    items: copiedItems,
    groups: [],
    warmup: null,
    cooldown: null,
    note: source.note ? `Копія: ${source.note}` : "",
    planned: true,
  };
  persistFizrukCustomExercises(resolver.created);
  persistFizrukWorkouts([newW, ...workouts]);
  const n = source.items.length;
  return {
    result: `Тренування скопійовано (${n} ${pluralExercises(n)}) на ${targetDate} (id:${wid})`,
    undo: () => deleteFizrukWorkout(newW),
  };
}
