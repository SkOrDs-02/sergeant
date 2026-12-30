import { weeklyTargetForDate, type Habit } from "@sergeant/routine-domain";
import { pluralTimes } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { anchoredTodayKey } from "./dayAnchor";
import { RECURRENCE_OPTIONS } from "./routineConstants";

/**
 * Назва розкладу звички. Гнучка звичка називає свою чинну ціль («3 рази на
 * тиждень»): підпис варіанта «N разів на тиждень» годиться лише для вибору.
 */
export function recurrenceLabel(habit: Habit): string {
  if (habit.recurrence === "flexible") {
    const n = weeklyTargetForDate(habit, anchoredTodayKey());
    return messages.routine.weeklyTarget
      .replace("{n}", String(n))
      .replace("{times}", pluralTimes(n));
  }
  return (
    RECURRENCE_OPTIONS.find((o) => o.value === (habit.recurrence || "daily"))
      ?.label ?? ""
  );
}
