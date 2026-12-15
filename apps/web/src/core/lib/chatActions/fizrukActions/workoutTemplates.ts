// Шаблони тренувань з чату: зберегти тренування як шаблон і запустити
// тренування з шаблону (L15 аудиту 2026-12-03). Шаблон тримає вправи й
// групи, не підходи: вага й кількість підходів сіються з історії так само,
// як у модулі (`buildTemplateWorkout`).
import { safeReadStringLS, safeRemoveLS } from "@shared/lib/storage/storage";
import { FizrukData } from "@sergeant/fizruk-domain";
import type { InjuryMark, Workout } from "@sergeant/fizruk-domain";
import { buildTemplateWorkout } from "@fizruk/lib/buildTemplateWorkout";
import { lsSet } from "../../hubChatUtils";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import {
  deleteFizrukWorkout,
  persistFizrukTemplates,
  persistFizrukWorkouts,
  readFizrukInjuries,
  readFizrukTemplates,
  readFizrukWorkouts,
} from "./shared";
import { injuryStartNote } from "./injuries";
import { ACTIVE_WORKOUT_KEY } from "./workoutDetail";
import type {
  ChatActionResult,
  SaveWorkoutTemplateAction,
  StartWorkoutAction,
} from "../types";

const NAME_MAX = 60;

export function saveWorkoutTemplate(
  action: SaveWorkoutTemplateAction,
): ChatActionResult {
  const workoutId = String(action.input?.workout_id ?? "").trim();
  const name = String(action.input?.name ?? "")
    .trim()
    .slice(0, NAME_MAX);
  if (!workoutId) return "Потрібен workout_id (id з query_workouts).";
  if (!name) return "Потрібна назва шаблону.";
  const source = readFizrukWorkouts().find((w) => w.id === workoutId);
  if (!source) return `Тренування не знайдено (id:${workoutId}).`;
  const exerciseIds = [
    ...new Set(source.items.map((it) => it.exerciseId).filter(Boolean)),
  ];
  if (exerciseIds.length === 0) {
    return "У цьому тренуванні немає вправ, які можна зберегти в шаблон.";
  }
  const idOfItem = new Map(source.items.map((it) => [it.id, it.exerciseId]));
  const groups = (source.groups ?? []).map((g) => ({
    id: g.id,
    ...(g.type ? { type: g.type } : {}),
    ...(g.restSec !== undefined ? { restSec: g.restSec } : {}),
    exerciseIds: g.itemIds
      .map((id) => idOfItem.get(id))
      .filter((id): id is string => Boolean(id)),
  }));
  const existing = readFizrukTemplates();
  const same = existing.find(
    (t) => t.name.trim().toLowerCase() === name.toLowerCase(),
  );
  const template = {
    id: `tpl_${Date.now().toString(36)}_${crypto.randomUUID()}`,
    name,
    exerciseIds,
    groups,

    updatedAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  persistFizrukTemplates([template, ...existing]);
  return {
    result: `Шаблон «${name}» збережено: ${exerciseIds.length} вправ (id:${template.id})${same ? `. Шаблон з такою назвою вже був (id:${same.id}), тепер їх два` : ""}`,
    undo: () =>
      persistFizrukTemplates(
        readFizrukTemplates().filter((t) => t.id !== template.id),
      ),
  };
}

/** Запуск тренування з шаблону: гілка `start_workout` із `template_id`. */
export function startWorkoutFromTemplate(
  action: StartWorkoutAction,
): ChatActionResult {
  const templateId = String(action.input?.template_id ?? "").trim();
  const tpl = readFizrukTemplates().find((t) => t.id === templateId);
  if (!tpl) {
    return `Шаблон не знайдено (id:${templateId}). (для моделі: перелічи шаблони через list_fizruk_items kind=templates і візьми id звідти)`;
  }
  const workouts = readFizrukWorkouts();
  const activeId = safeReadStringLS(ACTIVE_WORKOUT_KEY, null);
  if (activeId && workouts.some((w) => w.id === activeId && !w.endedAt)) {
    return `Вже є активне тренування (id:${activeId}). Спочатку заверши його (finish_workout).`;
  }
  const cache = getCachedFizrukSqliteState();
  const catalog = FizrukData.mergeExerciseCatalog(
    cache.refreshedAt === null ? [] : cache.customExercises,
    FizrukData.EXERCISES,
  );
  const byId = new Map(catalog.map((ex) => [ex.id, ex]));
  const picks = tpl.exerciseIds.flatMap((id) => {
    const def = byId.get(id);
    return def ? [def] : [];
  });
  if (picks.length === 0) {
    return `У шаблоні «${tpl.name}» немає вправ, які ще є в каталозі (id:${tpl.id}).`;
  }
  const marks = readFizrukInjuries() as InjuryMark[];
  const built = buildTemplateWorkout(tpl, picks, {
    workouts,
    injuryMarks: marks,
  });
  const note = String(action.input?.note ?? "").trim();
  const workout: Workout = { ...built, note: note || tpl.name, planned: false };
  persistFizrukWorkouts([workout, ...workouts]);
  lsSet(ACTIVE_WORKOUT_KEY, workout.id);
  persistFizrukTemplates(
    readFizrukTemplates().map((t) =>
      t.id === tpl.id ? { ...t, lastUsedAt: new Date().toISOString() } : t,
    ),
  );
  const skipped = tpl.exerciseIds.length - picks.length;
  return {
    result: `Тренування за шаблоном «${tpl.name}» розпочато: ${picks.length} вправ (id:${workout.id})${skipped > 0 ? `. ${skipped} вправ шаблону зникли з каталогу, їх пропущено` : ""}${injuryStartNote(picks, marks)}. Підходи в рядках плану зараховуються, коли їх відмітять виконаними`,
    undo: () => {
      deleteFizrukWorkout(workout);
      if (safeReadStringLS(ACTIVE_WORKOUT_KEY, null) === workout.id) {
        safeRemoveLS(ACTIVE_WORKOUT_KEY);
      }
    },
  };
}
