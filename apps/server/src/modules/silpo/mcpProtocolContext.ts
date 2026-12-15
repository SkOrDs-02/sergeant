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
  const issues =
    summarizeRpcIssues(error.message) ?? asciiRefusalHint(error.message);
  return {
    ...error,
    message,
    tool: toolName,
    step,
    ...(issues ? { issues } : {}),
  };
}

/** Скільки zod-issue з відмови `-32602` іде в підсумок. */
const MAX_RPC_ISSUES = 5;

function issueLabel(issue: unknown): string | null {
  if (issue === null || typeof issue !== "object") return null;
  const rec = issue as Record<string, unknown>;
  const code = rec["code"];
  if (typeof code !== "string" || !/^[\w-]{1,30}$/.test(code)) return null;
  const qualifier = [rec["format"], rec["expected"]].find(
    (v): v is string => typeof v === "string" && /^[\w-]{1,30}$/.test(v),
  );
  const path = Array.isArray(rec["path"])
    ? rec["path"]
        .map((p) => (typeof p === "number" ? "#" : String(p)))
        .filter((p) => /^[\w#-]{1,40}$/.test(p))
        .join(".")
    : "";
  return `${code}${qualifier ? `:${qualifier}` : ""}@${path}`;
}

/**
 * Відмова `-32602` (невалідні аргументи тули) несе zod-issues у JSON:
 * `[{"code":"invalid_format","format":"uuid","path":["products",0,"productId"],…}]`.
 * Звідси беремо лише код, формат чи очікуваний тип і шлях (індекси як `#`,
 * однакові issues з лічильником), тобто назви полів
 * нашого ж запиту, без значень і без `message` (Hard Rule #21). Саме цього
 * бракувало 2026-12-15: у Sentry було лише `rpcCode -32602` і жодного
 * натяку, яке поле Сільпо відкинув. `undefined`, коли issues не знайшлось.
 */
export function summarizeRpcIssues(message: string): string | undefined {
  const start = message.search(/\[\s*\{/);
  const end = message.lastIndexOf("]");
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const counts = new Map<string, number>();
  for (const issue of parsed) {
    const label = issueLabel(issue);
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const labels = [...counts].map(([l, n]) => (n > 1 ? `${l} x${n}` : l));
  if (labels.length === 0) return undefined;
  const shown = labels.slice(0, MAX_RPC_ISSUES).join(", ");
  const rest = labels.length - MAX_RPC_ISSUES;
  return rest > 0 ? `${shown} (+${rest})` : shown;
}

/** Скільки символів ASCII-підказки відмови йде в Sentry. */
const ASCII_HINT_MAX_CHARS = 160;

/**
 * Запасна підказка, коли в `-32602` немає JSON-масиву zod-issues
 * (2026-12-15 саме так: `issues` лишився порожнім). Лишає тільки ASCII:
 * кирилиця (назви товарів, адреси) вирізається цілком, UUID стають `<id>`,
 * числа лишаються, бо саме вони кажуть про ліміти. Hard Rule #21.
 */
export function asciiRefusalHint(message: string): string | undefined {
  const body = message.replace(/^.*?JSON-RPC error -?\d+:\s*/, "");
  const hint = body
    .replace(/\S+@\S+/g, "<email>")
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      "<id>",
    )
    .replace(/[^A-Za-z0-9 _.,:;()[\]{}"'<>=/+-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ASCII_HINT_MAX_CHARS);
  return hint ? `msg: ${hint}` : undefined;
}
