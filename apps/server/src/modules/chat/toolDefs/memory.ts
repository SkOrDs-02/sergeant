import type { AnthropicTool } from "./types.js";

/**
 * Канонічні категорії памʼяті. Дзеркалять ключі `CATEGORY_META` у
 * `apps/web/src/core/profile/memoryBank.ts` — секція «Памʼять ШІ» групує
 * записи саме по цьому полю, а клієнтський виконавець (`crossActions/
 * memoryHandlers.ts`) зводить усе поза цим списком у `other`.
 *
 * Тримаємо тут як `enum` у схемі, а не лише переліком у `description`:
 * прозовий перелік модель ігнорувала разом із самим полем (воно було
 * `optional`), і в проді практично все осідало в «Інше».
 */
const MEMORY_CATEGORIES = [
  "allergy",
  "diet",
  "goal",
  "training",
  "health",
  "preference",
  "other",
] as const;

export const MEMORY_TOOLS: AnthropicTool[] = [
  {
    name: "remember",
    // `strict: true` — grammar-constrained sampling гарантує, що `category`
    // приїде і буде з `enum`. Без нього `required` для не-strict tool-а
    // лишається проханням, а саме воно тут і не спрацювало. Бюджет
    // Anthropic (≤20 strict-tools на запит) це витримує: 14 → 15.
    strict: true,
    description:
      "Запамʼятати ОДИН факт про користувача: алергію, уподобання, ціль, обмеження тощо. Наприклад: 'запамʼятай що я не їм глютен'. Зберігається між сесіями. " +
      "Один виклик — один самодостатній факт коротким рядком. Почув кілька фактів — виклич інструмент кілька разів; склеєний в один запис абзац користувач не зможе видалити частинами, і семантичний пошук по ньому працює гірше.",
    input_schema: {
      type: "object",
      properties: {
        fact: {
          type: "string",
          description: "Один факт для запамʼятовування, коротким рядком",
        },
        category: {
          type: "string",
          enum: [...MEMORY_CATEGORIES],
          description:
            "Категорія факту — по ній групується список у профілі. Немає відповідної — 'other'.",
        },
      },
      required: ["fact", "category"],
    },
  },
  {
    name: "forget",
    // AI-CONTEXT: виконавець (`crossActions/memoryHandlers.ts`) видаляє лише
    // за точним id. До 2026-11-18 опис обіцяв «або текст факту для пошуку»,
    // і модель клала текст у `fact_id` (стенд: 6 із 6 прогонів). У блоці ДАНІ
    // факти профілю стоять без id, тож id береться лише з `my_profile`.
    // Видалення за текстом без підтвердження - продуктове рішення, не цей опис.
    description:
      "Видалити раніше запамʼятований факт за його id. 'Забудь про алергію на глютен': спершу my_profile, знайди факт, потім forget з його id.",
    input_schema: {
      type: "object",
      properties: {
        fact_id: {
          type: "string",
          description:
            "id факту з результату my_profile (після «id:»). Текст факту не є id.",
        },
      },
      required: ["fact_id"],
    },
  },
  {
    name: "my_profile",
    description:
      "Показати запамʼятовані факти про користувача й біометрію профілю (зріст, вік, стать, активність). 'Що ти про мене знаєш?'",
    input_schema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "Фільтр по категорії (опційно)",
        },
      },
    },
  },
  {
    name: "recall_memory",
    description:
      "Знайти в семантичній памʼяті схожі записи за запитом. Зараз там лише тижневі дайджести (digest) і явні факти про користувача (profile); " +
      "сирих записів їжі, тренувань чи витрат у ній НЕМАЄ — для них query_* інструменти відповідних модулів. " +
      "Викликай коли користувач просить нагадати або порадити щось на основі минулих підсумків чи відомих фактів про нього " +
      "(наприклад: 'що ти знаєш про мої цілі', 'нагадай підсумок минулого тижня'). Повертає список записів з оригінальним текстом і score близькості.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Текстовий запит для семантичного пошуку (наприклад, 'тренування на витривалість').",
        },
        top_k: {
          type: "number",
          description:
            "Скільки результатів повернути (1..50). За замовчуванням — серверний AI_MEMORY_TOP_K (8).",
        },
        sources: {
          type: "array",
          description:
            "Опційний фільтр по джерелах: digest, profile. Інші значення сервер відхиляє.",
          items: { type: "string" },
        },
      },
      required: ["query"],
    },
  },
];
