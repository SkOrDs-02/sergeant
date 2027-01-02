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
 * 2026-10-23). У Sentry сирий текст не йде: лише коди й шляхи zod-issues
 * або, без них, слова з білого списку й короткі числа (`asciiRefusalHint`).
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
    error.issues ??
    summarizeRpcIssues(error.message) ??
    asciiRefusalHint(error.message);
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

/** Скільки символів підказки відмови йде в Sentry. */
const REFUSAL_HINT_MAX_CHARS = 160;

/**
 * Слова, які можуть стояти в тексті відмови валідації (zod, MCP SDK, типові
 * бізнес-перевірки). Усе інше, зокрема імена, адреси й токени, стає `?`.
 */
const REFUSAL_HINT_WORDS = new Set(
  (
    "invalid input arguments argument params parameters for tool expected " +
    "received array must contain at most least element elements items item " +
    "too big small max maximum min minimum limit required number string " +
    "integer boolean object undefined null products product quantity " +
    "productid companyid branchid shoppingcartid cart branch company to have " +
    "be of not a an the is are multiple step stock exceeds exceed greater " +
    "less than or equal unknown unrecognized key keys missing found " +
    "duplicate uuid format type value values error mcp path code message " +
    "too_big too_small invalid_type invalid_format invalid_value custom out " +
    "range available per request batch allowed only with in on and " +
    "addquantity comment positive negative s " +
    // Відмови бекенду Сільпо (tool_error) бувають українською.
    "товар товару товари товарів кошик кошика кошику кількість кількості " +
    "недоступний недоступна недоступно недоступні немає нема в у на " +
    "наявності залишок залишку не знайдено знайдений помилка помилки " +
    "максимальна максимальний максимум мінімальна мінімальний мінімум крок " +
    "кроку кратна кратне має мають бути більше менше ніж перевищує " +
    "перевищено доставка доставки слот слоту магазин магазині філія філії " +
    "обмеження ліміт неправильний неправильна невірний невірна некоректний " +
    "некоректна значення формат поле поля і та або для з до від по " +
    "продається продажу ваговий вагового вага кг шт"
  ).split(" "),
);

/** Слова, після яких число в підказці лишається (межа ліміту). */
const LIMIT_WORDS = new Set(
  (
    "most least than max maximum min minimum limit step have exceeds exceed " +
    "equal quantity ніж максимум мінімум ліміт крок кроку перевищує більше менше до кількість"
  ).split(" "),
);

/**
 * Запасна підказка, коли в `-32602` немає JSON-масиву zod-issues
 * (2026-12-15 саме так: `issues` лишився порожнім), і підказка з відмови
 * тули кошика (`tool_error`, з 2026-12-16; там текст буває українською). Пропускає лише слова зі
 * списку {@link REFUSAL_HINT_WORDS} і одне число до 4 цифр одразу після слова
 * ліміту ({@link LIMIT_WORDS}); решта стає `?`, тож імена, адреси, телефони, номери замовлень і
 * токени в Sentry не потрапляють (Hard Rule #21).
 */
export function asciiRefusalHint(message: string): string | undefined {
  const body = message.replace(/^.*?JSON-RPC error -?\d+:\s*/, "");
  let prevWord = "";
  const tokens = body
    .split(/([^A-Za-z0-9_\u0400-\u04FF]+)/)
    .map((part, idx) => {
      if (idx % 2 === 1) {
        // З роздільника лишаємо лише пунктуацію.
        const punct = part.replace(/[^,.:;()[\]<>=]/g, "");
        return punct || " ";
      }
      if (part === "") return "";
      const word = part.toLowerCase();
      // Число лише одне і лише одразу після слова ліміту («at most 30»):
      // група цифр після іншої групи (картка, телефон, дата) стає `?`.
      const kept = /^\d{1,4}$/.test(part)
        ? LIMIT_WORDS.has(prevWord)
          ? part
          : "?"
        : REFUSAL_HINT_WORDS.has(word)
          ? part
          : "?";
      prevWord = kept === "?" || /^\d/.test(kept) ? "" : word;
      return kept;
    });
  const hint = tokens
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\?(?:\s*[,.:;]?\s*\?)+/g, "?")
    .trim()
    .slice(0, REFUSAL_HINT_MAX_CHARS);
  return /[A-Za-z\u0400-\u04FF]/.test(hint) ? `msg: ${hint}` : undefined;
}
