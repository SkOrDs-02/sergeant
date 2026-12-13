/**
 * Status: Active
 *
 * Запис плану тренувань, розпізнаного з файлу чи скріна в чаті (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-5): кожен день плану стає
 * окремим шаблоном Фізрука. Шаблон тримає вправи, не підходи: «підходи ×
 * повтори» з плану в нього не лягають, бо модуль сіє їх з історії вправи
 * (`buildTemplateWorkout`), як і для шаблонів, збережених із тренування.
 */
import type { AttachmentTrainingPlan } from "@sergeant/shared";
import { createChatExerciseResolver } from "./exerciseResolve";
import { attachmentExercisePool, resolveExercise } from "./attachmentWorkout";
import { rememberExerciseAliases } from "./attachmentExerciseAliases";
import {
  persistFizrukCustomExercises,
  persistFizrukTemplates,
  readFizrukTemplates,
} from "./shared";

const NAME_MAX = 60;

export interface AttachmentTrainingPlanResult {
  templates: number;
  exercises: number;
}

/** Назва шаблону дня: «План: День 1», без назви плану просто мітка дня. */
export function trainingPlanTemplateName(
  title: string | null,
  label: string,
): string {
  const day = label.trim() || "День";
  const name = title?.trim() ? `${title.trim()}: ${day}` : day;
  return name.slice(0, NAME_MAX);
}

export function recordAttachmentTrainingPlan(
  plan: AttachmentTrainingPlan,
  now: number = Date.now(),
): AttachmentTrainingPlanResult {
  const pool = attachmentExercisePool();
  const resolver = createChatExerciseResolver();
  const aliasPairs: { nameSource: string; exerciseId: string }[] = [];
  const stamp = new Date(now).toISOString();
  const templates = [];
  let exercises = 0;
  for (const day of plan.days) {
    const ids: string[] = [];
    for (const ex of day.exercises) {
      const def = resolveExercise(ex, pool, resolver);
      aliasPairs.push({ nameSource: ex.nameSource, exerciseId: def.id });
      if (!ids.includes(def.id)) ids.push(def.id);
    }
    if (ids.length === 0) continue;
    exercises += ids.length;
    templates.push({
      id: `tpl_${now.toString(36)}_${crypto.randomUUID()}`,
      name: trainingPlanTemplateName(plan.title, day.label),
      exerciseIds: ids,
      groups: [],
      updatedAt: stamp,
      lastUsedAt: null,
    });
  }
  if (templates.length === 0) {
    throw new Error("У плані немає жодної вправи.");
  }
  // Власні вправи ДО шаблонів: outbox отримає їх раніше (FK).
  persistFizrukCustomExercises(resolver.created);
  rememberExerciseAliases(aliasPairs);
  persistFizrukTemplates([...templates, ...readFizrukTemplates()]);
  return { templates: templates.length, exercises };
}
