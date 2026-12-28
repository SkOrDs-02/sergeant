/**
 * Status: Active
 *
 * Vision-виклик розпізнавання вкладень: один запит на пачку, основна модель,
 * а після її збою один раз запасна (спека § Модель розпізнавання). Транспорт
 * той самий, що в чека Фініка (`anthropicMessages` з retry, таймаутом,
 * метриками й обліком вартості), на власних змінних
 * (`OPENROUTER_ATTACHMENTS_MODEL`, `..._FALLBACK_MODEL`,
 * `LLM_ATTACHMENTS_PROVIDER`).
 *
 * Без ключа OpenRouter виклик іде прямо в Anthropic дешевою зоровою моделлю
 * (той самий принцип, що `receiptVisionViaOpenRouter`): деградуй до
 * робочого транспорту, а не віддай 401.
 */
import {
  anthropicMessages,
  extractAnthropicText,
} from "../../lib/anthropic.js";
import { makeAiProviderError } from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import { als } from "../../obs/requestContext.js";
import { env } from "../../env.js";
import {
  ATTACHMENTS_SYSTEM_PROMPT,
  buildAttachmentsUserPrompt,
} from "./prompt.js";

export const ATTACHMENTS_ANTHROPIC_MODEL = "claude-haiku-4-5-20251001";

/**
 * Моделі, для яких `thinking: {type: "disabled"}` перевірено живим викликом
 * через `/messages` шлюзу (2026-12-12, 200 і правильний JSON).
 *
 * AI-DANGER: модель з обовʼязковими міркуваннями на це поле відповідає 400.
 * Нова модель через env отримує запит без поля; додаєш сюди — спершу живий
 * виклик із полем.
 */
const REASONING_DISABLED_VERIFIED: ReadonlySet<string> = new Set([
  "google/gemini-3.1-flash-lite",
  "deepseek/deepseek-v4.1-flash",
]);

/** Поле глибини, яке прод додає в кінець тіла (стенд бере його ж). */
export function attachmentsReasoningFields(
  model: string,
): Record<string, unknown> {
  return REASONING_DISABLED_VERIFIED.has(model)
    ? { thinking: { type: "disabled" } }
    : {};
}

const STUB_TEXT = JSON.stringify({
  records: [
    {
      kind: "other",
      sourceApp: null,
      files: [0],
      confidence: 0.5,
      data: { description: "Тестове вкладення" },
    },
  ],
});

export interface AttachmentImage {
  base64: string;
  mediaType: string;
}

export interface AttachmentsVisionInput {
  images: AttachmentImage[];
  today: string | null;
  userId?: string | undefined;
  signal?: AbortSignal | undefined;
}

export function attachmentsViaOpenRouter(): boolean {
  return (
    env.LLM_ATTACHMENTS_PROVIDER === "openrouter" &&
    Boolean(env.OPENROUTER_API_KEY)
  );
}

/** Ланцюжок моделей: основна, потім запасна (якщо відрізняється). */
export function attachmentsModelChain(): string[] {
  if (!attachmentsViaOpenRouter()) return [ATTACHMENTS_ANTHROPIC_MODEL];
  const primary = env.OPENROUTER_ATTACHMENTS_MODEL;
  const fallback = env.OPENROUTER_ATTACHMENTS_FALLBACK_MODEL;
  return fallback && fallback !== primary ? [primary, fallback] : [primary];
}

/** Один запит до моделі: системний промпт, вміст повідомлення людини. */
interface AttachmentsCall {
  system: string;
  content: unknown[];
  maxTokens: number;
  endpoint: string;
  timeoutMs?: number | undefined;
  userId?: string | undefined;
  signal?: AbortSignal | undefined;
}

async function callOnce(model: string, call: AttachmentsCall): Promise<string> {
  const viaOpenRouter = attachmentsViaOpenRouter();
  const payload = {
    model,
    max_tokens: call.maxTokens,
    temperature: 0.1,
    system: call.system,
    messages: [{ role: "user", content: call.content }],
    ...(viaOpenRouter ? attachmentsReasoningFields(model) : {}),
  };
  const { response, data } = await anthropicMessages(
    env.ANTHROPIC_API_KEY,
    payload,
    {
      timeoutMs: call.timeoutMs ?? 30_000,
      endpoint: call.endpoint,
      allowOpenRouter: viaOpenRouter,
      traceId: als.getStore()?.traceId ?? undefined,
      ...(call.userId ? { userId: call.userId } : {}),
      signal: call.signal,
    },
  );
  if (!response || !response.ok) {
    throw makeAiProviderError({
      rawProviderMessage: (data as { error?: { message?: string } } | undefined)
        ?.error?.message,
      status: response?.status,
    });
  }
  return extractAnthropicText(data);
}

/** Основна модель, після її збою запасна; обрив клієнтом запасну не кличе. */
async function callChain(
  call: AttachmentsCall,
): Promise<{ text: string; model: string }> {
  const chain = attachmentsModelChain();
  let lastErr: unknown;
  for (const model of chain) {
    try {
      return { text: await callOnce(model, call), model };
    } catch (err) {
      lastErr = err;
      if (call.signal?.aborted) break;
      logger.warn({
        msg: "attachments_vision_model_failed",
        model,
        err: { message: (err as Error)?.message || String(err) },
      });
    }
  }
  throw lastErr;
}

/**
 * Повертає сирий текст моделі. Кидає, якщо впали всі моделі ланцюжка.
 * Обрив клієнтом (`signal.aborted`) запасну модель не запускає.
 */
export async function callAttachmentsVision(
  input: AttachmentsVisionInput,
): Promise<{ text: string; model: string }> {
  if (env.LLM_ATTACHMENTS_PROVIDER === "stub") {
    return { text: STUB_TEXT, model: "stub" };
  }
  return callChain({
    system: ATTACHMENTS_SYSTEM_PROMPT,
    // Пачка з 10 скрінів дає кілька записів із десятками підходів; 8000
    // токенів лишають запас, обрізаний JSON коштує всієї пачки.
    maxTokens: 8000,
    endpoint: "chat-attachments-recognize",
    userId: input.userId,
    signal: input.signal,
    content: [
      // PDF іде документом: шлюз і Anthropic приймають `document`
      // з base64 (живий виклик обох моделей ланцюжка 2026-12-14).
      ...input.images.map((img) => ({
        type: img.mediaType === "application/pdf" ? "document" : "image",
        source: {
          type: "base64",
          media_type: img.mediaType,
          data: img.base64,
        },
      })),
      {
        type: "text",
        text: buildAttachmentsUserPrompt({
          fileCount: input.images.length,
          today: input.today,
        }),
      },
    ],
  });
}

/**
 * Текстовий виклик без файлу: мапінг колонок таблиці (крок 5c) і
 * зіставлення вправ. `stubText` віддається в режимі `stub`.
 */
export async function callAttachmentsText(input: {
  system: string;
  prompt: string;
  stubText: string;
  endpoint: string;
  maxTokens: number;
  timeoutMs?: number | undefined;
  userId?: string | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ text: string; model: string }> {
  if (env.LLM_ATTACHMENTS_PROVIDER === "stub") {
    return { text: input.stubText, model: "stub" };
  }
  return callChain({
    system: input.system,
    maxTokens: input.maxTokens,
    endpoint: input.endpoint,
    timeoutMs: input.timeoutMs,
    userId: input.userId,
    signal: input.signal,
    content: [{ type: "text", text: input.prompt }],
  });
}
