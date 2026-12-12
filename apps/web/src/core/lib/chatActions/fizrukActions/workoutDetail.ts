// Деталі одного тренування для `query_workouts` з `workout_id`: id вправ і
// номери підходів, потрібні `edit_set` (L15 аудиту 2026-12-03). Показує
// тренування будь-якого стану (завершене, активне, заплановане).
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { formatNumberUk } from "@sergeant/shared";
import type { WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";
import { readFizrukWorkouts } from "./shared";
import type { ChatActionResult } from "../types";

export const ACTIVE_WORKOUT_KEY = "fizruk_active_workout_id_v1";

/** `80 кг × 8`, `45 с`, `400 м`, `20 кг × 40 м`; план без виконання з позначкою. */
export function formatSetLine(set: WorkoutSet): string {
  const parts: string[] = [];
  if (Number(set.weightKg) > 0)
    parts.push(`${formatNumberUk(set.weightKg)} кг`);
  const dims: string[] = [];
  if (Number(set.reps) > 0) dims.push(`${formatNumberUk(set.reps)} повт`);
  if (Number(set.durationSec) > 0) dims.push(`${set.durationSec} с`);
  if (Number(set.distanceM) > 0) dims.push(`${set.distanceM} м`);
  const text =
    [parts.join(" "), dims.join(" · ")].filter(Boolean).join(" × ") ||
    "порожньо";
  return set.done === false ? `${text} (план)` : text;
}

function itemLine(item: WorkoutItem): string {
  const sets = item.sets ?? [];
  const lines = sets.map((s, i) => `№${i + 1} ${formatSetLine(s)}`);
  return `${item.nameUk} (item:${item.id}): ${lines.join("; ") || "без підходів"}`;
}

export function workoutDetail(workoutId: string): ChatActionResult {
  const w = readFizrukWorkouts().find((x) => x.id === workoutId);
  if (!w) return `Тренування не знайдено (id:${workoutId}).`;
  const state = !w.endedAt
    ? safeReadStringLS(ACTIVE_WORKOUT_KEY, null) === w.id
      ? "активне"
      : "заплановане або незавершене"
    : "завершене";
  const when = formatDateShort(new Date(w.startedAt));
  const body = w.items.map(itemLine).join(" | ") || "без вправ";
  return `Тренування ${when} (id:${w.id}, ${state}): ${body}`;
}
