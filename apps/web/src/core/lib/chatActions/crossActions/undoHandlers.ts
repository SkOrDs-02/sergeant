import {
  UNDO_STACK_MAX_AGE_MS,
  clearUndoStack,
  isUndoEntryStale,
  peekUndoEntry,
  popUndoEntry,
  requireConfirmForTop,
  runEntryUndo,
} from "../undoStack";
import type { ChatActionResult } from "../types";

const STALE_MINUTES = Math.round(UNDO_STACK_MAX_AGE_MS / 60_000);

/**
 * `undo_last_action`: знімає верхній запис стека дій чату й викликає його
 * відкат. Чесні відповіді замість мовчазного відкату попередньої дії:
 * порожній стек, дія без відкату (названа, з порадою зробити вручну),
 * застарілий запис, дія вже скасована тостом.
 */
export function undoLastAction(): ChatActionResult {
  const top = peekUndoEntry();
  if (!top) {
    return "Скасовувати нічого: чат у цій сесії ще нічого не змінював або це було понад 15 хвилин тому.";
  }
  if (isUndoEntryStale(top)) {
    // Усі нижчі записи старші за верхній, тож застаріли теж.
    clearUndoStack();
    return `Остання дія застаріла (понад ${STALE_MINUTES} хв): ${top.summary}. Не відкочую, бо дані могли змінитись. Скажи людині виправити це вручну в модулі.`;
  }
  popUndoEntry();
  if (top.consumed) {
    requireConfirmForTop();
    return `Остання дія вже скасована: ${top.summary}. Попередню не чіпав.`;
  }
  if (!top.undo) {
    requireConfirmForTop();
    return `Остання дія не має автоматичного відкату: ${top.summary}. Попередні дії не чіпав. Скажи людині, що виправити це можна вручну в модулі.`;
  }
  try {
    runEntryUndo(top);
  } catch {
    requireConfirmForTop();
    return `Не вдалося скасувати: ${top.summary}. Скажи людині виправити це вручну в модулі.`;
  }
  return `Скасовано: ${top.summary}.`;
}
