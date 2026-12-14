/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Що з тексту помилок Сільпо MCP потрапляє в лог. До 2026-12-14
 * `protocol_error` не лишав причини ніде: ні в лозі, ні в Sentry, і збій
 * «У кошик Сільпо» читався лише як «тимчасово недоступний». Винесено з
 * `mcpClient.ts` через ліміт розміру модуля (Hard Rule #18).
 */
import { logger } from "../../obs/logger.js";
import type { McpError } from "./mcpClient.js";

/** Скільки символів тексту відмови Сільпо потрапляє в лог. */
export const SILPO_REFUSAL_LOG_MAX_CHARS = 200;

/**
 * Текст відмови тули пише Сільпо, і він може зачепити поля покупки (Hard
 * Rule #21). Для діагностики вистачає початку, тож у лог іде не більше
 * `SILPO_REFUSAL_LOG_MAX_CHARS` символів і повна довжина (рішення власника
 * 2026-10-23). Повний текст лишається лише в `message` помилки.
 */
export function logToolRefusal(toolName: string, refusal: string): void {
  logger.warn({
    msg: "silpo_mcp_tool_error",
    tool: toolName,
    detail: refusal.slice(0, SILPO_REFUSAL_LOG_MAX_CHARS),
    detailLength: refusal.length,
  });
}

/**
 * Для `protocol_error` додає до помилки тулу й крок і пише причину в лог;
 * решту видів повертає як є. Текст пише Сільпо
 * (HTTP-статус чи JSON-RPC-помилка), тож у лог іде той самий обрізаний
 * початок, що й у відмови тули (Hard Rule #21, рішення власника
 * 2026-10-23); у Sentry текст не йде (`protocolErrorExtra` у `receipts.ts`).
 */
export function withProtocolContext(
  error: McpError,
  toolName: string,
  step: "initialize" | "tools/call",
): McpError {
  if (error.kind !== "protocol_error") return error;
  const message = `${toolName}: ${error.message}`;
  logger.warn({
    msg: "silpo_mcp_protocol_error",
    tool: toolName,
    step,
    detail: message.slice(0, SILPO_REFUSAL_LOG_MAX_CHARS),
  });
  return { ...error, message, tool: toolName, step };
}
