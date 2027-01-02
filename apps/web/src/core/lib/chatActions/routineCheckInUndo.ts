/**
 * Status: Active
 *
 * Undo чат-відмітки звички, винесений з `routineActions.ts` (Hard Rule #18).
 *
 * AI-CONTEXT: undo повертає ПОПЕРЕДНІЙ стан дня, а не виконує нову заяву
 * користувача: «не зміг», який зняла відмітка, повертається редʼюсером з
 * `restore: true` (обходить гейти «майбутній день» і «зайвий день гнучкої
 * звички з добраною ціллю»; інакше відмітка, що сама добрала ціль, робила б
 * повернення пропуску неможливим). Подія `routine_habit_checked` (`undone` /
 * `done`) іде тим самим спільним шляхом, що й UI та хаб, і не йде на no-op.
 */
import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import { anchoredCompletionBounds } from "../../../modules/routine/lib/dayAnchor";
import { afterChatCheckIn } from "../../../modules/routine/lib/habitCheckIn";
import { noteManualCompletionChange } from "../../../modules/routine/lib/routineCounterStorage";
import {
  applySetHabitSkip,
  applyToggleHabitCompletion,
} from "@sergeant/routine-domain";
import type { HabitSkip } from "@sergeant/routine-domain";

/** Undo чат-відмітки: зняти її й повернути «не зміг», якщо він був. */
export function undoChatCheckIn(
  habitId: string,
  dateKey: string,
  previousSkip: HabitSkip | undefined,
): void {
  const cur = loadRoutineState();
  if (!cur.completions[habitId]?.includes(dateKey)) return;
  const reverted = applyToggleHabitCompletion(
    cur,
    habitId,
    dateKey,
    anchoredCompletionBounds(),
  );
  const restored = previousSkip
    ? applySetHabitSkip(
        reverted,
        habitId,
        dateKey,
        previousSkip.reason,
        previousSkip.note,
        { restore: true },
      )
    : reverted;
  if (restored === cur) return;
  saveRoutineState(restored);
  // Undo знімає відмітку: як і рука в UI, глушить автовідмітку (П-13).
  noteManualCompletionChange(cur, reverted, habitId, dateKey);
  afterChatCheckIn(cur, reverted, habitId, dateKey);
}

/** Undo чат-зняття відмітки: повернути її (подія `done`, якщо змінилось). */
export function undoChatUncheck(habitId: string, dateKey: string): void {
  const cur = loadRoutineState();
  if (
    cur.completions[habitId]?.includes(dateKey) ||
    cur.skips?.[habitId]?.[dateKey]
  )
    return;
  const next = applyToggleHabitCompletion(
    cur,
    habitId,
    dateKey,
    anchoredCompletionBounds(),
  );
  if (next === cur) return;
  saveRoutineState(next);
  afterChatCheckIn(cur, next, habitId, dateKey);
}
