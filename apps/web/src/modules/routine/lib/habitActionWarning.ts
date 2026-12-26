/** Status: Active. Перевірка дії після оновлення звички на іншому пристрої. */
import type { Habit, RoutineState } from "./types";

// Звіряємо саме те, що бачив користувач. Нова відмітка чи нотатка
// не скасовує підтвердження й потрапить до свіжого знімка для повернення.
export function habitActionWarning(
  state: RoutineState,
  expected: Pick<Habit, "id" | "name" | "archived">,
): string | null {
  const current = state.habits.find((habit) => habit.id === expected.id);
  if (!current) return "Звички немає у списку. Перевір, чи вона ще доступна.";
  if (
    current.name !== expected.name ||
    !!current.archived !== !!expected.archived
  )
    return "Звичка змінилася. Перевір її у списку й повтори дію.";
  return null;
}
