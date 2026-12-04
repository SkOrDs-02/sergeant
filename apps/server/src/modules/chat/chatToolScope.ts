import { env } from "../../env.js";
import { chatToolScopeTotal } from "../../obs/metrics.js";
import type { DashboardModuleId } from "@sergeant/shared";
import type { AnthropicContentBlock } from "./chatShared.js";
import { MORE_TOOLS_NAME } from "./toolDefs/moreTools.js";
import { modelSupportsToolSearch } from "./toolSearch.js";

/**
 * Вибірковий реєстр інструментів першого ходу (`CHAT_TOOL_SCOPE=screen`).
 *
 * Навіщо: моделі шлюзу (gemini/deepseek/glm) не мають tool search і кешу, тож
 * отримують увесь реєстр (111 інструментів, ~64 КБ JSON) на кожному першому
 * ході й платять за нього щоразу. Коли клієнт відкрив чат з екрана модуля
 * (`active_module`), моделі йде вузький набір: модуль екрана + крос-модульні +
 * utility + memory + мета-інструмент `more_tools`.
 *
 * Протокол ескалації. Виклик `more_tools` сервер НЕ віддає клієнту: він
 * повторює той самий перший хід один раз із повним реєстром (без рекурсії:
 * у повному реєстрі `more_tools` немає). Стрім: текст не затримуємо, тож
 * ескалація можлива, лише поки людина нічого не бачила (`chatFirstTurnStream`
 * обриває upstream на старті блоку `more_tools`); якщо модель устигла написати
 * вступ, виклик відкидається (`stripMoreToolsCalls`), хід віддається як є, а
 * метрика рахує `escalation_late`.
 *
 * AI-DANGER: на `claude-*` з tool search не діє: зміна набору tools ламає кеш
 * префікса (ADR-0039). Метрики й логи без тексту запиту (Hard Rule #21).
 */

/**
 * Модуль екрана, під який треба звузити реєстр, або `null` (повний реєстр):
 * прапорець вимкнено, екрана немає або модель має tool search.
 */
export function toolScopeScreen(
  model: string,
  screen: DashboardModuleId | null | undefined,
): DashboardModuleId | null {
  if (env.CHAT_TOOL_SCOPE !== "screen" || !screen) return null;
  if (env.CHAT_TOOL_SEARCH && modelSupportsToolSearch(model)) return null;
  return screen;
}

export function isMoreToolsCall(block: AnthropicContentBlock): boolean {
  return block.type === "tool_use" && block.name === MORE_TOOLS_NAME;
}

export function containsMoreToolsCall(
  content: readonly AnthropicContentBlock[],
): boolean {
  return content.some(isMoreToolsCall);
}

/** Прибирає виклики `more_tools` (їм нема виконавця на клієнті). */
export function stripMoreToolsCalls(
  content: readonly AnthropicContentBlock[],
): AnthropicContentBlock[] {
  return content.filter((b) => !isMoreToolsCall(b));
}

export type ToolScopeOutcome =
  "scoped" | "escalated" | "escalation_late" | "full";

export function recordToolScope(outcome: ToolScopeOutcome): void {
  chatToolScopeTotal.inc({ outcome });
}
