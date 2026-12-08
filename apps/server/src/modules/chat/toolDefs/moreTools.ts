import { DASHBOARD_MODULE_IDS } from "@sergeant/shared";
import type { AnthropicTool } from "./types.js";

/**
 * Мета-інструмент вибіркового реєстру (`CHAT_TOOL_SCOPE=screen`).
 *
 * AI-DANGER: це НЕ клієнтський інструмент і його НЕ можна додавати в `TOOLS`,
 * `ALL_HUBCHAT_TOOL_NAMES` чи `toolDefs/index`: у нього немає виконавця на вебі
 * (`toolParity.test.ts` вимагає виконавця для кожного імені з реєстру), а схема
 * `toolCallSchema` його не знає. Живе лише на сервері: `buildToolsPayload`
 * докладає його у вузький набір, а `chat.ts` перехоплює виклик, повторює перший
 * хід із повним реєстром і НІКОЛИ не віддає його клієнту, у `tool_calls_raw`
 * чи в синтез (`chatToolScope.ts`).
 *
 * Опис навмисно короткий: цей рядок їде в КОЖЕН вузький запит.
 */
export const MORE_TOOLS_NAME = "more_tools";

export const MORE_TOOLS_TOOL: AnthropicTool = {
  name: MORE_TOOLS_NAME,
  description:
    "Потрібна дія в іншому модулі: Фінік/Їжа/Фізрук/Рутина. Викликай, коли серед доступних інструментів немає потрібного.",
  input_schema: {
    type: "object",
    properties: {
      module: {
        type: "string",
        enum: [...DASHBOARD_MODULE_IDS],
        description: "Модуль, інструмент якого потрібен",
      },
    },
    required: ["module"],
    additionalProperties: false,
  },
};
