/**
 * Status: Active
 *
 * Відповідь людини на картку відкладених дій (`pendingActions.ts`):
 * «Підтвердити» виконує їх, «Не треба» лише закриває картку.
 */
import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { chatReminderKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { useToast } from "@shared/hooks/useToast";
import { executeActions } from "../../lib/hubChatActions";
import type { ChatMessage } from "../../lib/hubChatUtils";
import {
  isPendingExpired,
  isUndoTargetChanged,
  readPendingActions,
} from "./pendingActions";
import { reportExecutedTools } from "./secondToolRound";
import { buildTurnCards } from "./turnCards";
import { turnRefsField } from "./turnRefs";

export type PendingActionsAnswerHandler = (
  messageId: string,
  confirmed: boolean,
) => void;

interface PendingActionsDeps {
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  activeId?: string | undefined;
  /** Запис у бесіду, де стоїть картка, навіть коли вже відкрито іншу. */
  updateSessionMessages?:
    | ((
        sessionId: string,
        updater: SetStateAction<ChatMessage[]>,
        options?: { immediate: boolean },
      ) => void)
    | undefined;
}

export function usePendingActions({
  messages,
  setMessages,
  activeId,
  updateSessionMessages,
}: PendingActionsDeps): PendingActionsAnswerHandler {
  const toast = useToast();
  const queryClient = useQueryClient();
  // Подвійний тап встигає до перемальовування картки: дія має бути одна.
  const answeredRef = useRef(new Set<string>());

  return useCallback(
    (messageId, confirmed) => {
      const pending = readPendingActions(
        messages.find((m) => m.id === messageId)?.pendingActions,
      );
      if (!pending || pending.state !== "pending") return;
      if (answeredRef.current.has(messageId)) return;

      const patch = (fn: (m: ChatMessage) => ChatMessage): void => {
        const updater = (list: ChatMessage[]) =>
          list.map((m) => (m.id === messageId ? fn(m) : m));
        if (updateSessionMessages && activeId)
          updateSessionMessages(activeId, updater, { immediate: true });
        else setMessages(updater);
      };
      if (
        confirmed &&
        (isPendingExpired(pending) || isUndoTargetChanged(pending))
      ) {
        // Картку намальовано ще до зміни дня чи нової дії: перемалювати, щоб
        // замість кнопок стояла причина.
        patch((m) => ({ ...m }));
        return;
      }
      answeredRef.current.add(messageId);
      // Стан змінюється ДО виконання: закритий посеред запису чат не
      // запропонує виконати те саме вдруге.
      patch((m) => ({
        ...m,
        pendingActions: { ...pending, state: confirmed ? "done" : "dismissed" },
      }));
      if (!confirmed) return;

      void executeActions(
        pending.calls as Parameters<typeof executeActions>[0],
      ).then((results) => {
        reportExecutedTools(results, toast);
        const { cards, uncardedText } = buildTurnCards(pending.calls, results);
        const { toolRefs } = turnRefsField(pending.calls, results);
        patch((m) => ({
          ...m,
          cards: [...(m.cards ?? []), ...cards],
          text: [m.text, uncardedText].filter(Boolean).join("\n\n"),
          ...(toolRefs
            ? {
                toolRefs: [m["toolRefs"], toolRefs]
                  .filter((r) => typeof r === "string" && r !== "")
                  .join("\n"),
              }
            : {}),
        }));
        void queryClient.invalidateQueries({
          queryKey: hubKeys.preview("finyk"),
        });
        void queryClient.invalidateQueries({ queryKey: chatReminderKeys.all });
      });
    },
    [
      activeId,
      messages,
      queryClient,
      setMessages,
      toast,
      updateSessionMessages,
    ],
  );
}
