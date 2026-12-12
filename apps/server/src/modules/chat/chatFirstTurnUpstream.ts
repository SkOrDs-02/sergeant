import type { Request, Response } from "express";
import { makeAiProviderError } from "../../obs/errors.js";
import {
  type FirstTurnSse,
  streamFirstTurnToSse,
} from "./chatFirstTurnStream.js";
import {
  type ToolScopeOutcome,
  containsMoreToolsCall,
  stripMoreToolsCalls,
} from "./chatToolScope.js";
import type { AnthropicContentBlock } from "./chatShared.js";
import { callAnthropicWithContinuation } from "./chatUpstream.js";
import { MORE_TOOLS_NAME } from "./toolDefs/moreTools.js";
import { SYSTEM_PROMPT_VERSION } from "./tools.js";

/**
 * Виклик моделі першого ходу (JSON або стрім) з ескалацією вибіркового реєстру
 * (`chatToolScope.ts`). Винесено з `chat.ts` (Hard Rule #18).
 *
 * Ескалація: вузький набір → модель викликала `more_tools` → ТОЙ САМИЙ запит
 * один раз повторюється з повним реєстром (`fullPayload`), без рекурсії: у
 * повному реєстрі мета-інструмента немає, а на повторі стрім лише ховає його
 * (`hideOnly`) на випадок, якщо модель усе одно його вигадає.
 *
 * Стрім: текст не затримується, тож перший видимий знак не відкладається, а
 * повтор можливий лише ДО першого видимого кадру (upstream обривається на
 * старті блоку `more_tools`). Вступ перед `more_tools` робить повтор неможливим:
 * виклик відкидається (`escalation_late`), відповідь іде як є.
 */
export interface FirstTurnUpstreamParams {
  req: Request;
  res: Response;
  apiKey: string;
  payload: Record<string, unknown>;
  /** Той самий запит із повним реєстром (для ескалації). */
  fullPayload: () => Record<string, unknown>;
  scoped: boolean;
  stream: boolean | undefined;
  signal: AbortSignal;
  traceId: string;
  userId: string | undefined;
  handlerStartedAt: number;
  attemptTimeoutMs: number;
  totalTimeoutMs: number;
}

export type FirstTurnUpstreamResult =
  /** Потік уже закрито (збій із кадром `err` або клієнт пішов). */
  | { outcome: "closed" }
  | {
      outcome: "ok";
      /** Без викликів `more_tools`: їм нема виконавця на клієнті. */
      content: AnthropicContentBlock[];
      sse: FirstTurnSse | undefined;
      toolScopeOutcome: ToolScopeOutcome;
    };

export async function runFirstTurnUpstream(
  p: FirstTurnUpstreamParams,
): Promise<FirstTurnUpstreamResult> {
  let toolScopeOutcome: ToolScopeOutcome = p.scoped ? "scoped" : "full";

  if (p.stream) {
    const callStream = (payload: Record<string, unknown>, retry: boolean) =>
      streamFirstTurnToSse({
        req: p.req,
        res: p.res,
        apiKey: p.apiKey,
        payload,
        signal: p.signal,
        traceId: p.traceId,
        userId: p.userId,
        promptVersion: SYSTEM_PROMPT_VERSION,
        attemptTimeoutMs: p.attemptTimeoutMs,
        totalTimeoutMs: p.totalTimeoutMs,
        handlerStartedAt: p.handlerStartedAt,
        ...(p.scoped
          ? {
              escalateOn: MORE_TOOLS_NAME,
              ...(retry ? { hideOnly: true } : {}),
            }
          : {}),
      });
    let streamed = await callStream(p.payload, false);
    if (streamed.outcome === "escalate") {
      toolScopeOutcome = "escalated";
      streamed = await callStream(p.fullPayload(), true);
    }
    if (streamed.outcome !== "ok") return { outcome: "closed" };
    if (streamed.droppedEscalation) toolScopeOutcome = "escalation_late";
    return {
      outcome: "ok",
      content: stripMoreToolsCalls(streamed.content),
      sse: streamed.sse,
      toolScopeOutcome,
    };
  }

  const callJson = async (
    payload: Record<string, unknown>,
  ): Promise<AnthropicContentBlock[]> => {
    const { response, data } = await callAnthropicWithContinuation(
      p.apiKey,
      payload,
      {
        timeoutMs: p.attemptTimeoutMs,
        maxTotalMs: p.totalTimeoutMs,
        retryOnTimeout: true,
        endpoint: "chat",
        signal: p.signal,
        promptVersion: SYSTEM_PROMPT_VERSION,
        traceId: p.traceId,
        ...(p.userId !== undefined ? { userId: p.userId } : {}),
      },
    );
    if (!response?.ok) {
      throw makeAiProviderError({
        rawProviderMessage: data?.error?.message,
        status: response?.status,
      });
    }
    return data?.content || [];
  };
  let content = await callJson(p.payload);
  if (p.scoped && containsMoreToolsCall(content)) {
    toolScopeOutcome = "escalated";
    content = await callJson(p.fullPayload());
  }
  return {
    outcome: "ok",
    content: stripMoreToolsCalls(content),
    sse: undefined,
    toolScopeOutcome,
  };
}
