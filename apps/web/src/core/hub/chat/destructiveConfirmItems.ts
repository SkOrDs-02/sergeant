/** @status Active */
import {
  requiresConfirmation,
  requiresConfirmationOnFileTurn,
} from "@sergeant/shared";
import { topUndoNeedsConfirm } from "../../lib/chatActions/undoStack";
import {
  isSilpoCartDeferred,
  pinSilpoCartItems,
} from "../../lib/chatActions/silpoCartAction";
import { summarizeDestructiveToolInput } from "./destructiveConfirmSummary";
import type { ToolCallEnvelope } from "./toolCallSchema";
import { isUndoRequest } from "./undoRequest";
import type { DestructiveConfirmItem } from "./useDestructiveConfirm";

/**
 * Пункти діалогу підтвердження для незворотних викликів батча (порожньо —
 * діалогу немає).
 *
 * `userMessage` передає ТІЛЬКИ перший хід: `undo_last_action` обходить діалог,
 * лише коли повідомлення людини саме є проханням скасувати. Другий раунд
 * (після `tool_result` із чужим текстом) повідомлення не передає, тож гейт
 * там діє завжди.
 */
export function destructiveConfirmItems(
  toolCalls: readonly ToolCallEnvelope[],
  opts: {
    userMessage?: string;
    fileTurn?: boolean;
    /** Виклики, які не виконаються: людину спершу питають словами. */
    ask?: ReadonlyMap<string, string>;
  } = {},
): DestructiveConfirmItem[] {
  const listBuiltInBatch = toolCalls.some(
    (tc) => tc.name === "build_shopping_list",
  );
  for (const tc of toolCalls) {
    if (tc.name === "add_to_silpo_cart") {
      pinSilpoCartItems(tc.input as Record<string, unknown>, {
        listBuiltInBatch,
      });
    }
  }
  return toolCalls
    .filter((tc) => {
      if (opts.ask?.has(tc.id)) return false;
      // Кошик, відкладений до перегляду нового списку, нічого не пише.
      if (
        tc.name === "add_to_silpo_cart" &&
        isSilpoCartDeferred(tc.input as Record<string, unknown>)
      ) {
        return false;
      }
      // Хід із файлом: згоди просить усе, що змінює дані (текст файлу
      // пише хто завгодно). Виняток для «скасуй» тут не діє.
      if (opts.fileTurn) return requiresConfirmationOnFileTurn(tc.name);
      // Після відмови верхнім лежить СТАРІШИЙ запис: «скасуй» про нього не
      // просило, тож діалог називає його і питає.
      if (
        tc.name === "undo_last_action" &&
        isUndoRequest(opts.userMessage) &&
        !topUndoNeedsConfirm()
      ) {
        return false;
      }
      return requiresConfirmation(tc.name);
    })
    .map((tc) => {
      const summary = summarizeDestructiveToolInput(
        tc.name,
        tc.input as Record<string, unknown>,
      );
      return summary ? { name: tc.name, summary } : { name: tc.name };
    });
}
