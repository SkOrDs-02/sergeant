import { safeReadStringLS } from "@shared/lib/storage/storage";
import { formatDateShort } from "@shared/lib/time/formatDate";
import {
  deleteFizrukWorkout,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import type { ChatActionResult, DeleteWorkoutAction } from "../types";

const ACTIVE_KEY = "fizruk_active_workout_id_v1";

/**
 * Видалити тренування за id (id беруться з `query_workouts`). Активне
 * тренування не чіпаємо: його спершу треба завершити (`finish_workout`),
 * інакше лишився б висячий `fizruk_active_workout_id_v1`. Undo повертає
 * знімок тренування тим самим dual-write, що й створення.
 */
export function deleteWorkout(action: DeleteWorkoutAction): ChatActionResult {
  const id = String(action.input?.workout_id ?? "").trim();
  if (!id) return "Потрібен workout_id (id з query_workouts).";
  const workouts = readFizrukWorkouts();
  const target = workouts.find((w) => w.id === id);
  if (!target) return `Тренування не знайдено (id:${id}).`;
  if (safeReadStringLS(ACTIVE_KEY, null) === id) {
    return "Це активне тренування: спершу заверши його (finish_workout), потім видаляй.";
  }
  deleteFizrukWorkout(target);
  const when = formatDateShort(new Date(target.startedAt));
  const names = target.items.map((it) => it.nameUk).join(", ");
  return {
    result: `Тренування від ${when}${names ? ` (${names})` : ""} видалено (id:${id}).`,
    undo: () => {
      const current = readFizrukWorkouts();
      if (current.some((w) => w.id === id)) return;
      persistFizrukWorkouts([target, ...current]);
    },
  };
}
