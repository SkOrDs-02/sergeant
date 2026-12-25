/**
 * Другий раунд інструментів на клієнті (С-2 (б), спека
 * `docs/work/specs/hubchat-second-tool-round.md`).
 *
 * Сервер віддає виклики запису другого раунду у формі `tool_calls`-відповіді
 * першого ходу (`apps/server/src/modules/chat/chatSecondRound.ts`). Тут вони
 * проходять ті самі ворота, що й виклики першого раунду: структурний фаєрвол
 * `parseToolCalls` і підтвердження незворотного (канон §8) ПЕРЕД виконанням.
 * Нових підтверджень понад наявні раунд не додає.
 */
import type { ChatResponse } from "@sergeant/api-client";
import {
  ANALYTICS_EVENTS,
  getToolModule,
  isStateMutatingTool,
  requiresConfirmation,
  requiresConfirmationOnFileTurn,
} from "@sergeant/shared";
import { logger } from "@shared/lib";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { executeActions } from "../../lib/hubChatActions";
import { stripTechnicalIds } from "../../lib/chatDisplayText";
import {
  pushUndoEntry,
  runEntryUndo,
  topUndoNeedsConfirm,
} from "../../lib/chatActions/undoStack";
import { trackEvent } from "../../observability/analytics";
import { summarizeDestructiveToolInput } from "./destructiveConfirmSummary";
import {
  isSilpoCartDeferred,
  pinSilpoCartItems,
} from "../../lib/chatActions/silpoCartAction";
import { keepReplayableToolBlocks } from "./replayableToolBlocks";
import { parseToolCalls, type ToolCallEnvelope } from "./toolCallSchema";
import { isUndoRequest } from "./undoRequest";
import type { UseDestructiveConfirmResult } from "./useDestructiveConfirm";

type ExecutedActionResult = Awaited<ReturnType<typeof executeActions>>[number];
type ConfirmRequest = UseDestructiveConfirmResult["request"];
type ToastApi = Parameters<typeof showUndoToast>[0];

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
  opts: { userMessage?: string; fileTurn?: boolean } = {},
): Array<{ name: string; summary?: string }> {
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

/**
 * Телеметрія і undo-тости виконаних інструментів: одна точка для обох раундів.
 * `success` береться зі структурного `ok`, не з тексту результату.
 */
export function reportExecutedTools(
  results: readonly ExecutedActionResult[],
  toast: ToastApi,
): void {
  for (const r of results) {
    trackEvent(ANALYTICS_EVENTS.HUBCHAT_TOOL_INVOKED, {
      tool: r.name,
      module: getToolModule(r.name),
      success: r.ok,
      latency_ms: r.latencyMs,
    });
  }
  for (const r of results) {
    // Результат пишеться для моделі й несе `(id:…)`; людині — без.
    const text = stripTechnicalIds(r.result);
    // Стек для «скасуй останнє»: КОЖНА мутуюча дія, і та, що відкату не має
    // (інакше відкотилась би попередня). `ok === false` нічого не змінила.
    const entry =
      r.ok !== false &&
      r.name !== "undo_last_action" &&
      isStateMutatingTool(r.name)
        ? pushUndoEntry({
            tool: r.name,
            summary: text.length > 100 ? `${text.slice(0, 99)}…` : text,
            undo: r.undo ?? null,
          })
        : null;
    if (!r.undo) continue;
    const undo = r.undo;
    // Тост і стек ділять одноразовість через запис стека.
    showUndoToast(toast, {
      msg: text,
      onUndo: entry ? () => void runEntryUndo(entry) : undo,
    });
  }
}

export type SecondRoundOutcome =
  | {
      kind: "executed";
      toolCalls: ToolCallEnvelope[];
      results: ExecutedActionResult[];
      toolResults: Array<{ tool_use_id: string; content: string }>;
      /** Блоки `tool_calls_raw` другого раунду, які прийме сервер. */
      replay: unknown[];
      /** Квиток другого раунду: синтез після запису не списує ще одну одиницю (AI-5). */
      ticket?: string;
    }
  /** Людина відмовилась від незворотної дії: нічого не виконано. */
  | { kind: "cancelled" }
  /** Структурно биті виклики: нічого не виконано. */
  | { kind: "invalid" };

export async function runSecondToolRound(
  data: ChatResponse,
  deps: {
    confirm: ConfirmRequest;
    /** Підпис кроку на час виконання (С-1 (б)). */
    onExecuting: (toolNames: string[]) => void;
    /** Людина приклала до цього ходу файл: згоди просить будь-який запис. */
    fileTurn?: boolean;
  },
): Promise<SecondRoundOutcome> {
  const parsed = parseToolCalls(data.tool_calls);
  if (!parsed.ok) {
    logger.warn("[hub-chat] second-round tool_calls schema mismatch", {
      issues: parsed.issues,
    });
    trackEvent(ANALYTICS_EVENTS.HUBCHAT_ERROR, { kind: "parse" });
    return { kind: "invalid" };
  }
  const toolCalls = parsed.value;
  const confirmItems = destructiveConfirmItems(toolCalls, {
    fileTurn: deps.fileTurn ?? false,
  });
  if (confirmItems.length > 0 && !(await deps.confirm(confirmItems))) {
    return { kind: "cancelled" };
  }
  deps.onExecuting(toolCalls.map((tc) => tc.name));
  const results = await executeActions(
    toolCalls as Parameters<typeof executeActions>[0],
  );
  return {
    kind: "executed",
    toolCalls,
    results,
    toolResults: toolCalls.map((tc, idx) => ({
      tool_use_id: tc.id,
      content: results[idx]?.result ?? "",
    })),
    replay: keepReplayableToolBlocks(data.tool_calls_raw) ?? [],
    ...(data.round_trip_ticket ? { ticket: data.round_trip_ticket } : {}),
  };
}
