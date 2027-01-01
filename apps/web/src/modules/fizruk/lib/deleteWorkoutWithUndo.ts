/**
 * Last validated: 2026-10-08
 * Status: Active
 *
 * Видалення ЗАВЕРШЕНОГО тренування з undo-тостом — спільний шлях для
 * свайпу в `WorkoutHistoryList` і кнопки «Видалити тренування» на
 * `WorkoutSummaryView` (ux-11, аудит 2026-10-01: свайп — touch-only жест,
 * мишею й клавіатурою завершене тренування видалити було неможливо,
 * WCAG 2.1.1 / 2.5.1). Один хелпер, щоб обидві точки входу не розійшлись
 * у тексті тосту чи в знімку для відновлення.
 *
 * Знімок береться ДО `deleteWorkout`: після нього запису в списку вже немає,
 * а `restoreWorkout` повертає саме його (з тим самим id).
 */
import { checkWorkoutClock } from "./workoutClock";
import { getFizrukWriteOwner } from "./sqliteWriter/index";
import type { ToastApi } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";

import { messages } from "@shared/i18n/uk";
import type { Workout } from "@sergeant/fizruk-domain";

export interface DeleteWorkoutWithUndoArgs {
  toast: ToastApi;
  /** Знімок тренування, яке видаляємо — з нього працює undo. */
  workout: Workout;
  deleteWorkout: (id: string) => void;
  restoreWorkout: (workout: Workout) => void;
}

export function canDeleteWorkout(id: string, toast: ToastApi): boolean {
  return checkWorkoutClock(id, toast, "delete");
}

// Запис із деталей повертається через SQLite, іноді вже після закриття тоста.
// Чекаємо лише на екрані Історії, з якого людина натиснула «Повернути».
function focusAfterUndo(list: HTMLElement, id: string) {
  // Поки тост зникає, кнопка «Повернути» ще кілька кадрів тримає фокус.
  const undo = document.activeElement?.closest("[data-toast-id] button");
  const viewport = list.closest(".overflow-y-auto");
  const observer = new MutationObserver(tryFocus);
  const frame = requestAnimationFrame(() => {
    observer.observe(list, { childList: true, subtree: true });
    tryFocus();
  });
  const timeout = window.setTimeout(stop, 1500);
  function stop() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.clearTimeout(timeout);
  }
  function tryFocus() {
    const focused = document.activeElement;
    if (!list.isConnected || (focused !== document.body && focused !== undo)) {
      stop();
      return;
    }
    const row = Array.from(
      list.querySelectorAll<HTMLElement>("[data-history-workout-id]"),
    ).find((node) => node.dataset["historyWorkoutId"] === id);
    const button = row?.querySelector("button");
    if (!button) return;
    stop();
    const bounds = viewport?.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    if (bounds && (rect.bottom <= bounds.top || rect.top >= bounds.bottom))
      return;
    button.focus({ preventScroll: true });
  }
}

export function deleteWorkoutWithUndo({
  toast,
  workout,
  deleteWorkout,
  restoreWorkout,
}: DeleteWorkoutWithUndoArgs): boolean {
  if (!canDeleteWorkout(workout.id, toast)) return false;
  const owner = getFizrukWriteOwner();
  deleteWorkout(workout.id);
  showUndoToast(toast, {
    msg: messages.fizruk.workoutHistory.deletedToast,
    onUndo: () => {
      if (owner !== getFizrukWriteOwner()) return;
      const list =
        workout.endedAt &&
        document.querySelector<HTMLElement>("[data-workout-history]");
      restoreWorkout(workout);
      if (list) focusAfterUndo(list, workout.id);
    },
  });
  return true;
}
