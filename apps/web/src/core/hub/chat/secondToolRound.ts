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
} from "@sergeant/shared";
import { logger } from "@shared/lib";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { stripTechnicalIds } from "../../lib/chatDisplayText";
import { pushUndoEntry, runEntryUndo } from "../../lib/chatActions/undoStack";
import { trackEvent } from "../../observability/analytics";
import { keepReplayableToolBlocks } from "./replayableToolBlocks";
import { parseToolCalls } from "./toolCallSchema";
import type { UseDestructiveConfirmResult } from "./useDestructiveConfirm";
import { duplicateDeleteAnswers, type ChatReply } from "./duplicateDeleteGuard";
import { destructiveConfirmItems } from "./destructiveConfirmItems";
import {
  executeTurn,
  type ExecutedActionResult,
  type TurnExecution,
} from "./pendingActions";
import type { AttachmentCardState } from "./attachments/attachmentTypes";

type ConfirmRequest = UseDestructiveConfirmResult["request"];
type ToastApi = Parameters<typeof showUndoToast>[0];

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
  | (TurnExecution & {
      kind: "executed";
      /** Блоки `tool_calls_raw` другого раунду, які прийме сервер. */
      replay: unknown[];
      /** Квиток другого раунду: синтез після запису не списує ще одну одиницю (AI-5). */
      ticket?: string;
    })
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
    /**
     * Модель бачить вміст файлу: запис чекає згоди карткою в стрічці, а
     * вміст цих карток-чернеток не записується зовсім (`pendingActions.ts`).
     */
    fileCards?: readonly AttachmentCardState[] | null;
    /** Історія ДО цього повідомлення (`duplicateDeleteGuard.ts`). */
    messages: readonly ChatReply[];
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
  const fileCards = deps.fileCards ?? null;
  const ask = duplicateDeleteAnswers(toolCalls, deps.messages);
  const confirmItems = fileCards
    ? []
    : destructiveConfirmItems(toolCalls, { ask });
  if (confirmItems.length > 0 && !(await deps.confirm(confirmItems))) {
    return { kind: "cancelled" };
  }
  if (!fileCards) deps.onExecuting(toolCalls.map((tc) => tc.name));
  return {
    kind: "executed",
    ...(await executeTurn(toolCalls, fileCards, ask)),
    replay: keepReplayableToolBlocks(data.tool_calls_raw) ?? [],
    ...(data.round_trip_ticket ? { ticket: data.round_trip_ticket } : {}),
  };
}
