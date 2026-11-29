import type { Request, Response } from "express";
import type { z } from "zod";
import { env } from "../../env/env.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { parseBody } from "../../http/validate.js";
import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";
import { ShoppingListSchema } from "../../http/schemas.js";
import { ValidationError, makeAiProviderError } from "../../obs/errors.js";
import { getLLMProvider, invokeLLM } from "../../lib/llm/provider.js";
import {
  JSON_TEXT_STYLE_RULE,
  pantryPromptSection,
} from "../../lib/prompt-builders.js";
import { NUTRITION_AI_TIMEOUTS_MS } from "./timeouts.js";
import { isParsedJson, makeAiBadOutputError } from "./aiOutput.js";
import { abortOnClientClose } from "../../http/clientAbort.js";

export type ShoppingListInput = z.infer<typeof ShoppingListSchema>;

type WithAnthropicKey = Request & {
  anthropicKey?: string;
  user?: { id: string };
};

interface ShoppingItem {
  id: string;
  name: string;
  quantity: string;
  note: string;
  checked: false;
}

interface ShoppingCategory {
  name: string;
  items: ShoppingItem[];
}

const L = PANTRY_CATEGORY_LABELS;

/**
 * Перелік категорій для промпту - ті самі мітки, що й у коморі (одна
 * таксономія Харчування, рішення власника 2026-10-01). До цієї дати промпт
 * просив у моделі власні 11 назв («Мʼясо та риба», «Хлібобулочні вироби»),
 * яких комора не знала; клієнт зводить стару й нову відповідь до категорій
 * комори (`@sergeant/nutrition-domain`, `migrateShoppingListCategories`).
 */
const CATEGORY_LIST = Object.values(L)
  .map((label) => `"${label}"`)
  .join(", ");

export const SYSTEM = `Ти помічник з планування покупок і харчування. Відповідай ТІЛЬКИ українською.
Поверни ТІЛЬКИ валідний JSON без markdown і без додаткового тексту.
${JSON_TEXT_STYLE_RULE}

Формат JSON:
{
  "categories": [
    {
      "name": string,
      "items": [
        { "name": string, "quantity": string, "note": string }
      ]
    }
  ]
}

Категорії (поле "name" категорії бери ЛИШЕ з цього переліку, дослівно; нових назв не вигадуй, використовуй лише доречні):
${CATEGORY_LIST}

Правила класифікації (категорія залежить від того, що це за товар у магазині, а не з чого його зроблено):
- Гриби (печериці, шампіньйони, лисички, гливи тощо) → "${L.vegetables}"
- Молоко, сир, йогурт, вершки, вершкове масло, кефір, яйця → "${L.dairy_eggs}"
- Мʼясо, птиця, ковбаси, сосиски → "${L.meat}"; риба, морепродукти → "${L.fish}"
- Крупи, макарони, борошно, хліб → "${L.grains}"
- Олія, сіль, цукор, мед, спеції, оцет → "${L.pantry}"
- Соуси, кетчуп, майонез, томатна паста → "${L.sauces}"; арахісова чи шоколадна паста → "${L.spreads}"
- Товар, якому не підходить жодна категорія вище → "${L.other}"

ГОЛОВНЕ ПРАВИЛО – що НЕ потрапляє в список:
1. Продукт уже є в коморі (блок нижче). Пройдись по коморі ПЕРЕД тим, як
   писати список, і викресли кожен збіг. Купити вдруге те, що лежить удома, –
   найдорожча помилка цього екрана.
2. Продукту немає в жодному рецепті. Ні солі, ні спецій, ні олії, ні «базових»
   про запас – нічого, чого ти не бачив у списку інгредієнтів вище.
3. Продукт уже є в списку. Той самий продукт із кількох рецептів – ОДИН пункт
   із підсумованою кількістю.

Усе потрібне вже вдома – поверни {"categories": []}, але ЛИШЕ коли комора
справді покриває кожен продукт. Порожній список при порожній коморі – це не
відповідь, а збій: якщо в коморі немає продуктів зі страв, вони мусять бути в
списку. Вигаданий пункт відправить людину в магазин по те, що їй не потрібно.

Оформлення:
- quantity: вказуй кількість (напр. "500 г", "1 шт", "2 пачки")
- note: якщо потрібна порада або уточнення – додай стисло, інакше ""`;

/**
 * Промпт списку покупок – рівно той, що йде в прод (винесено заради стенду
 * `scripts/eval/pipelines.nutrition.ts`).
 *
 * Кидає `ValidationError`, коли нема ні рецептів, ні тижневого плану –
 * інваріант лишається на місці, лише переїхав разом зі своїм єдиним
 * користувачем.
 */
/**
 * Правила джерела «тижневий план» (D4): у рядках днів стоять страви, а не
 * готовий перелік інгредієнтів, і кількостей там може не бути зовсім.
 */
const WEEK_PLAN_RULES = `Це ТИЖНЕВИЙ ПЛАН: рядки нижче – страви по днях, а не перелік інгредієнтів.
- Виведи типові інгредієнти кожної страви (рядок «Продукти вдома» не рахуй як рецепт) і порахуй потребу на ВСІ дні разом: однакові продукти з різних днів – ОДИН пункт із підсумованою кількістю.
- Кількості бери з рядків, де вони є. Де їх немає – оціни типові порції на одну людину і напиши орієнтовну кількість у quantity з одиницею (г, мл, шт, уп).
- Від потреби відніми комору. Не повертай порожній список, поки в коморі немає продуктів із цих страв.`;

/**
 * Чи є у вході хоч якийсь текст страв/інгредієнтів, з якого можна скласти
 * список. Порожній список на такому вході при порожній коморі – збій моделі
 * (`AI_BAD_OUTPUT`), а не «усе вже вдома».
 */
export function shoppingInputHasContent(input: ShoppingListInput): boolean {
  const { recipes, weekPlan } = input;
  if (Array.isArray(recipes) && recipes.length > 0) {
    return recipes.some(
      (r) => Array.isArray(r?.ingredients) && r.ingredients.length > 0,
    );
  }
  return (
    Array.isArray(weekPlan?.days) &&
    weekPlan.days.some((d) => Array.isArray(d?.meals) && d.meals.length > 0)
  );
}

export function buildShoppingListPrompt(input: ShoppingListInput): {
  system: string;
  user: string;
} {
  const { recipes, weekPlan, pantryItems, locale } = input;
  const loc = String(locale || "uk-UA");
  let fromWeekPlan = false;

  const pantrySec = pantryPromptSection({
    pantry: pantryItems,
    preset: "shoppingList",
    label: "Що вже є в коморі (НЕ додавай до списку покупок)",
  });

  let ingredientsList = "";

  if (Array.isArray(recipes) && recipes.length > 0) {
    ingredientsList = recipes
      .map((r) => {
        const title = r?.title || "Рецепт";
        const ings = Array.isArray(r?.ingredients)
          ? r.ingredients.join(", ")
          : "";
        return `• ${title}: ${ings || "без деталей"}`;
      })
      .join("\n");
  } else if (
    weekPlan &&
    Array.isArray(weekPlan.days) &&
    weekPlan.days.length > 0
  ) {
    fromWeekPlan = true;
    ingredientsList = weekPlan.days
      .map((d) => {
        const day = d?.label || "День";
        const meals = Array.isArray(d?.meals) ? d.meals.join("; ") : "";
        return `• ${day}: ${meals}`;
      })
      .join("\n");
  }

  if (!ingredientsList) {
    throw new ValidationError("Потрібно передати рецепти або тижневий план.");
  }

  const prompt = `Мова: ${loc}.

${pantrySec}

Страви / рецепти з яких треба скласти список покупок:
${ingredientsList}
${fromWeekPlan ? `\n${WEEK_PLAN_RULES}\n` : ""}
Склади список покупок, виключи все що вже є в коморі, згрупуй за категоріями.`;

  return { system: SYSTEM, user: prompt };
}

/**
 * POST /api/nutrition/shopping-list – скласти список покупок з рецептів.
 * CORS / token / quota / rate-limit виставляє роутер.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const apiKey = (req as WithAnthropicKey).anthropicKey as string;
  const userId = (req as WithAnthropicKey).user?.id;

  const input = parseBody(ShoppingListSchema, req);
  const prompt = buildShoppingListPrompt(input);

  const provider = getLLMProvider({
    provider: env.LLM_NUTRITION_PROVIDER,
    anthropicApiKey: apiKey,
    openrouterModel: env.OPENROUTER_NUTRITION_MODEL,
  });
  const result = await invokeLLM(provider, {
    model: env.NUTRITION_MODEL,
    maxTokens: 1200,
    temperature: 0.15,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    timeoutMs: NUTRITION_AI_TIMEOUTS_MS.shoppingList,
    endpoint: "shopping-list",
    signal: abortOnClientClose(res),
    ...(userId ? { userId } : {}),
  });
  if (!result.ok) {
    throw makeAiProviderError({
      rawProviderMessage: result.error,
      status: result.status,
    });
  }

  const out = result.text;
  const jsonParsed = extractJsonFromText(out);

  // Обірваний / не-JSON вивід: 502 (квота повертається). Порожній, але
  // валідний список (усе вже в коморі) лишається 200.
  if (!isParsedJson(jsonParsed))
    throw makeAiBadOutputError(res, "shopping-list");

  const obj: Record<string, unknown> =
    jsonParsed && typeof jsonParsed === "object" && !Array.isArray(jsonParsed)
      ? (jsonParsed as Record<string, unknown>)
      : {};

  const seenNames = new Set<string>();
  const normalize = (s: string): string =>
    s.toLowerCase().replace(/\s+/g, " ").trim();

  const rawCategories = Array.isArray(obj["categories"])
    ? (obj["categories"] as unknown[])
    : [];

  const categories: ShoppingCategory[] = rawCategories
    .map((cat): ShoppingCategory | null => {
      if (!cat || typeof cat !== "object") return null;
      const catRec = cat as Record<string, unknown>;
      // Назву категорії віддаємо як є (форма відповіді не змінилась): моделі
      // ставлять мітку з переліку, а старі чи вигадані назви клієнт зводить
      // до категорій комори за назвою позиції. Порожня назва - «Інше».
      const name = String(catRec["name"] || "").trim() || L.other;
      const rawItems = Array.isArray(catRec["items"])
        ? (catRec["items"] as unknown[])
        : [];
      const items = rawItems
        .map((item): ShoppingItem | null => {
          if (!item || typeof item !== "object") return null;
          const itemRec = item as Record<string, unknown>;
          const itemName = String(itemRec["name"] || "").trim();
          if (!itemName) return null;
          const key = normalize(itemName);
          if (seenNames.has(key)) return null;
          seenNames.add(key);
          return {
            id: `si_${Date.now()}_${crypto.randomUUID()}`,
            name: itemName,
            quantity: String(itemRec["quantity"] || "").trim(),
            note: String(itemRec["note"] || "").trim(),
            checked: false,
          };
        })
        .filter((v): v is ShoppingItem => Boolean(v));
      if (items.length === 0) return null;
      return { name, items };
    })
    .filter((v): v is ShoppingCategory => Boolean(v));

  // Порожній список при порожній коморі й непорожньому плані/рецептах – збій
  // моделі, а не «усе вже вдома» (D4): 502 AI_BAD_OUTPUT, квота повертається.
  // Коли комора непорожня, порожній список лишається законним 200.
  if (
    categories.length === 0 &&
    (input.pantryItems?.length ?? 0) === 0 &&
    shoppingInputHasContent(input)
  ) {
    throw makeAiBadOutputError(res, "shopping-list");
  }

  res.status(200).json({
    categories,
    rawText: categories.length === 0 ? out || null : null,
  });
}
