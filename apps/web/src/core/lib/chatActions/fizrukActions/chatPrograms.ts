// Програми тренувань з чату: показати активну й сьогоднішній день, змінити
// активну програму, стартувати тренування дня програми. Усе йде тими самими
// доменними функціями й шляхом запису, що й UI (`useTrainingProgram`,
// `useFizrukProgramStart`). Редагувати дні програми чат не вміє: каталог
// вбудований, змінити його можна лише вибором програми.
import {
  ACTIVE_PROGRAM_KEY,
  BUILTIN_PROGRAMS,
  buildPlannedSets,
  lighterWeekSets,
  ownProgramRun,
  resolveProgramWeek,
  startProgramRun,
  type ProgramRun,
  FizrukData,
  programExercisePlan,
  resolveProgramDay,
  type InjuryMark,
  type TrainingProgramDef,
  type Workout,
} from "@sergeant/fizruk-domain";
import {
  measureToItemType,
  resolveExerciseMeasure,
  withMeasureMirror,
} from "@sergeant/fizruk-domain/domain";
import {
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import { currentExerciseMeasurePrefs } from "@fizruk/lib/exerciseMeasurePrefsCache";
import { programStartWeightKg } from "@fizruk/lib/programStartWeight";
import { lsSet } from "../../hubChatUtils";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractProgramsSnapshot,
  peekFizrukDualWriteState,
} from "../../../../modules/fizruk/lib/fizrukDualWriteState";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import {
  isFizrukDualWriteRegistered,
  triggerFizrukDualWrite,
} from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  deleteFizrukWorkout,
  persistFizrukWorkouts,
  readFizrukInjuries,
  readFizrukWorkouts,
} from "./shared";
import { injuryStartNote } from "./injuries";
import { ACTIVE_WORKOUT_KEY } from "./workoutDetail";
import type {
  ChatActionResult,
  SetActiveProgramAction,
  StartWorkoutAction,
} from "../types";

function activeProgramId(): string | null {
  const cache = getCachedFizrukSqliteState();
  if (cache.refreshedAt !== null)
    return cache.programs?.activeProgramId ?? null;
  return safeReadStringLS(ACTIVE_PROGRAM_KEY);
}

interface ProgramSelection {
  readonly activeProgramId: string | null;
  readonly run?: ProgramRun | null;
}

function currentSelection(): ProgramSelection {
  return {
    activeProgramId: activeProgramId(),
    run: getCachedFizrukSqliteState().programs?.run ?? null,
  };
}

function selectionFor(id: string): ProgramSelection {
  return { activeProgramId: id, run: startProgramRun(id) };
}

const NO_SELECTION: ProgramSelection = { activeProgramId: null, run: null };

function catalogNames(): Map<string, string> {
  const cache = getCachedFizrukSqliteState();
  return new Map(
    FizrukData.mergeExerciseCatalog(
      cache.refreshedAt === null ? [] : cache.customExercises,
      FizrukData.EXERCISES,
    ).map((ex) => [ex.id, ex.name?.uk || ex.name?.en || ex.id]),
  );
}

function findProgram(id: string | null): TrainingProgramDef | null {
  return BUILTIN_PROGRAMS.find((p) => p.id === id) ?? null;
}

/**
 * Рядок `list_fizruk_items kind=programs`: каталог, активна програма і день,
 * який вона пропонує зараз (курсор П-10: за слотом після останнього
 * повноцінного тренування програми, без журналу за розкладом).
 */
export function describePrograms(): string {
  const activeId = activeProgramId();
  const rows = BUILTIN_PROGRAMS.map(
    (p) =>
      `${p.name} (id:${p.id}) · ${p.days} дн/тиждень, ${p.durationWeeks} тиж.${p.id === activeId ? " · активна" : ""}`,
  );
  const active = findProgram(activeId);
  if (!active) {
    return `Програми: ${rows.join("; ")}. Активної програми немає. (для моделі: активувати програму можна через set_active_program, дні програми чат не редагує)`;
  }
  const workouts = readFizrukWorkouts();
  const run = ownProgramRun(active, currentSelection().run);
  const week = resolveProgramWeek(active, workouts, run);
  const day = resolveProgramDay(active, workouts, new Date(), run?.startedAt);
  const names = catalogNames();
  const pick = day.today ?? day.rest;
  const weekLine = week
    ? `, тиждень ${week.week} з ${week.weeks}${week.lighter ? ", легший" : ""}`
    : "";
  let dayLine = "Дня програми зараз немає.";
  if (week?.finished) {
    dayLine =
      "Програму пройдено. (для моделі: set_active_program з тим самим id починає її спочатку)";
  } else if (pick) {
    const list = pick.session.exerciseIds
      .slice(0, 6)
      .map((id) => names.get(id) ?? id)
      .join(", ");
    const more = pick.session.exerciseIds.length > 6 ? "…" : "";
    const where = `«${pick.schedule.name}» (день ${pick.slot + 1} з ${active.schedule.length}): ${list}${more}`;
    if (day.today) {
      dayLine = `Сьогодні за програмою ${where}`;
    } else if (day.rest) {
      dayLine = day.rest.doneToday
        ? `Сьогодні день програми вже зроблено, далі ${where}`
        : `Сьогодні відпочинок за розкладом, далі ${where} через ${day.rest.daysFromNow} дн`;
    }
  }
  return `Програми: ${rows.join("; ")}. Активна: «${active.name}» (id:${active.id})${weekLine}. ${dayLine}. (для моделі: старт дня програми це start_workout із program_day=true, зміна програми це set_active_program, дні програми чат не редагує)`;
}

/**
 * Записати активну програму тим самим шляхом, що `useTrainingProgram.persist`:
 * dual-write у SQLite, застарілий LS-ключ лише для гостя без зареєстрованого
 * контексту. `from` і `to` задаємо явно: кеш у момент undo ще може не знати
 * про попередній запис, і diff з сирого кешу був би порожнім.
 */
function writeActiveProgram(
  from: ProgramSelection,
  to: ProgramSelection,
): void {
  if (isFizrukDualWriteRegistered() || to.activeProgramId === null) {
    safeRemoveLS(ACTIVE_PROGRAM_KEY);
  } else {
    safeWriteLS(ACTIVE_PROGRAM_KEY, to.activeProgramId);
  }
  const base = peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(
      { ...base, programs: extractProgramsSnapshot(from) },
      { ...base, programs: extractProgramsSnapshot(to) },
    );
  } catch {
    /* trigger is fire-and-forget: never propagate */
  }
}

export function setActiveProgram(
  action: SetActiveProgramAction,
): ChatActionResult {
  const raw = action.input?.program_id;
  const id = typeof raw === "string" ? raw.trim() : "";
  const selection = currentSelection();
  const current = selection.activeProgramId;
  if (!id) {
    const prev = findProgram(current);
    if (!prev) return "Активної програми й так немає.";
    writeActiveProgram(selection, NO_SELECTION);
    return {
      result: `Програму «${prev.name}» знято, тренування й історія лишились`,
      undo: () => writeActiveProgram(NO_SELECTION, selection),
    };
  }
  const next = findProgram(id);
  if (!next) {
    return `Програму не знайдено (id:${id}). (для моделі: перелічи програми через list_fizruk_items kind=programs і візьми id звідти)`;
  }
  const week = resolveProgramWeek(next, readFizrukWorkouts(), selection.run);
  if (current === next.id && !week?.finished) {
    return `Програма «${next.name}» уже активна.`;
  }
  const chosen = selectionFor(next.id);
  writeActiveProgram(selection, chosen);
  return {
    result: `Активна програма: «${next.name}» (id:${next.id}), ${next.days} дн/тиждень. Сьогоднішній день показує list_fizruk_items kind=programs`,
    undo: () => writeActiveProgram(chosen, selection),
  };
}

/** Гілка `start_workout` із `program_day`: тренування дня активної програми. */
export function startWorkoutFromProgramDay(
  action: StartWorkoutAction,
): ChatActionResult {
  const program = findProgram(activeProgramId());
  if (!program) {
    return "Активної програми немає. (для моделі: спершу set_active_program, id бери з list_fizruk_items kind=programs)";
  }
  const workouts = readFizrukWorkouts();
  const activeId = safeReadStringLS(ACTIVE_WORKOUT_KEY, null);
  if (activeId && workouts.some((w) => w.id === activeId && !w.endedAt)) {
    return `Вже є активне тренування (id:${activeId}). Спочатку заверши його (finish_workout).`;
  }
  const run = ownProgramRun(program, currentSelection().run);
  const week = resolveProgramWeek(program, workouts, run);
  if (week?.finished) {
    return `Програму «${program.name}» пройдено. (для моделі: set_active_program з id:${program.id} починає її спочатку, або обери іншу)`;
  }
  const lighterWeek = week?.lighter === true;
  const day = resolveProgramDay(program, workouts, new Date(), run?.startedAt);
  const pick = day.today ?? day.rest;
  if (!pick) return `У програмі «${program.name}» немає дня для старту.`;

  const cache = getCachedFizrukSqliteState();
  const catalog = FizrukData.mergeExerciseCatalog(
    cache.refreshedAt === null ? [] : cache.customExercises,
    FizrukData.EXERCISES,
  );
  const byId = new Map(catalog.map((ex) => [ex.id, ex]));
  const picks = pick.session.exerciseIds.flatMap((id) => {
    const def = byId.get(id);
    return def ? [def] : [];
  });
  if (picks.length === 0) {
    return `У дні «${pick.schedule.name}» немає вправ, які ще є в каталозі.`;
  }
  const marks = readFizrukInjuries() as InjuryMark[];
  const prefs = currentExerciseMeasurePrefs();
  const items = picks.map((ex) => {
    const measure = resolveExerciseMeasure(ex, prefs);
    const type = measureToItemType(measure);
    const isStrength = type === "strength";
    const plan = programExercisePlan(pick.session, ex, measure);
    const weight = isStrength
      ? programStartWeightKg(
          ex,
          workouts,
          pick.session.progressionKg,
          marks,
          lighterWeek,
        )
      : 0;
    return withMeasureMirror({
      id: `i_${crypto.randomUUID()}`,
      exerciseId: ex.id,
      nameUk: ex.name?.uk || ex.name?.en || ex.id,
      primaryGroup: ex.primaryGroup || "",
      musclesPrimary: ex.muscles?.primary || [],
      musclesSecondary: ex.muscles?.secondary || [],
      measure,
      type,
      sets: buildPlannedSets(
        isStrength || plan.kind === "time"
          ? lighterWeek
            ? lighterWeekSets(plan.sets)
            : plan.sets
          : 1,
        weight,
        plan.kind === "time"
          ? { durationSec: plan.secMin }
          : isStrength
            ? { reps: plan.repsMin }
            : undefined,
      ),
      durationSec: 0,
      ...(type === "distance" ? { distanceM: 0 } : {}),
    } as Workout["items"][number]);
  });
  const note = String(action.input?.note ?? "").trim();
  const workout: Workout = {
    id: `w_${crypto.randomUUID()}`,

    startedAt: new Date().toISOString(),
    endedAt: null,
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: note || pick.schedule.name,
    programRef: { programId: program.id, slot: pick.slot },
  };
  persistFizrukWorkouts([workout, ...workouts]);
  lsSet(ACTIVE_WORKOUT_KEY, workout.id);
  const skipped = pick.session.exerciseIds.length - picks.length;
  const restNote = day.today ? "" : " (за розкладом сьогодні відпочинок)";
  const injuryNote = injuryStartNote(picks, marks);
  return {
    result: `Тренування програми «${program.name}», день «${pick.schedule.name}»${restNote} розпочато: ${picks.length} вправ (id:${workout.id})${skipped > 0 ? `. ${skipped} вправ зникли з каталогу, їх пропущено` : ""}${injuryNote}. Підходи в рядках плану зараховуються, коли їх відмітять виконаними`,
    undo: () => {
      deleteFizrukWorkout(workout);
      if (safeReadStringLS(ACTIVE_WORKOUT_KEY, null) === workout.id) {
        safeRemoveLS(ACTIVE_WORKOUT_KEY);
      }
    },
  };
}
