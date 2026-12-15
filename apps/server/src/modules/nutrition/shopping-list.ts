import type { Request, Response } from "express";
import type { z } from "zod";
import { env } from "../../env/env.js";
import { logger } from "../../obs/logger.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { parseBody } from "../../http/validate.js";
import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";
import { ShoppingListSchema } from "../../http/schemas.js";
import { ValidationError, makeAiProviderError } from "../../obs/errors.js";
import { getLLMProvider, invokeLLM } from "../../lib/llm/provider.js";
import { clipText } from "../../lib/nutritionResponse.js";
import {
  JSON_TEXT_STYLE_RULE,
  pantryPromptSection,
} from "../../lib/prompt-builders.js";
import { NUTRITION_AI_TIMEOUTS_MS } from "./timeouts.js";
import {
  isMaxTokensCut,
  isParsedJson,
  makeAiBadOutputError,
} from "./aiOutput.js";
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

function buildSystem(mainRules: string): string {
  return `Ти помічник з планування покупок і харчування. Відповідай ТІЛЬКИ українською.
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

${mainRules}

Оформлення:
- quantity: ОБОВʼЯЗКОВА кількість із одиницею (напр. "500 г", "1.2 кг", "6 шт")
- note: якщо потрібна порада або уточнення – додай стисло, інакше ""`;
}

/**
 * Правила БЕЗ прапорця `pantryHandledByClient` (мобільний, старий веб-бандл):
 * клієнт сам комору не віднімає, тож модель мусить це зробити. Раніше тут
 * стояло «викресли кожен збіг» і поруч «віднімай» (суперечність): тепер
 * віднімається кількість, а не викреслюється за наявністю.
 */
const LEGACY_RULES = `ГОЛОВНЕ ПРАВИЛО – що НЕ потрапляє в список:
1. Продукт уже є в коморі (блок нижче). Від потреби ВІДНІМАЙ кількість із
   комори, а не викреслюй продукт за самою наявністю: потрібно 2280 г курки,
   в коморі 1,2 кг – у список іде 1080 г. Викреслюй пункт лише коли комора
   покриває потребу повністю. Якщо кількість у коморі не вказана – вважай,
   що продукт є, і не додавай його.
2. Продукту немає в жодному рецепті. Ні солі, ні спецій, ні олії, ні «базових»
   про запас – нічого, чого ти не бачив у списку інгредієнтів вище.
3. Продукт уже є в списку. Той самий продукт із кількох рецептів – ОДИН пункт
   із підсумованою кількістю.

Усе потрібне вже вдома – поверни {"categories": []}. Порожній список це
правильна відповідь, а не помилка: вигаданий пункт відправить людину в магазин
по те, що їй не потрібно.
`;

/**
 * Лише НАЗВИ продуктів комори (L2): кількості модель не бачить і не віднімає,
 * але називає продукт списку так само, як у коморі, щоб клієнт зіставив
 * ключі точно.
 */
const PANTRY_NAMES_LIMIT = 60;
function pantryNamesBlock(items: ShoppingListInput["pantryItems"]): string {
  const names = [
    ...new Set(
      (items ?? [])
        .map((i) =>
          String(typeof i === "string" ? i : (i?.name ?? ""))
            .trim()
            .slice(0, 60),
        )
        .filter(Boolean),
    ),
  ].slice(0, PANTRY_NAMES_LIMIT);
  if (names.length === 0) return "";
  return `Продукти, що вже є вдома (лише назви, кількості НЕ враховуй і нічого не віднімай): ${names.join("; ")}.
Якщо продукт зі списку покупок – це той самий продукт, що вже є в цьому переліку, назви його точно так, як у переліку; не вигадуй уточнень (відсоток жирності, сорт, «куряче»/«курка»), яких немає в плані чи в переліку.

`;
}

/** Правила З прапорцем: повна потреба, віднімає клієнт. */
const CLIENT_PANTRY_RULES = `ГОЛОВНЕ ПРАВИЛО – що потрапляє в список:
1. Повертай ПОВНУ потребу на весь період за рецептами чи планом, з кількістю
   й одиницею (г, кг, мл, л, шт) для КОЖНОГО пункту. Комору не враховуй і
   нічого з неї не віднімай: різницю з наявним удома рахує застосунок сам, а
   віднімання на твоєму боці дає зайві втрати (продукт, що є вдома лише
   частково, зникав би зі списку).
2. Включай лише продукти, що є в рецептах чи плані. Ні солі, ні спецій, ні
   олії, ні «базових» про запас – нічого, чого ти не бачив у списку страв.
3. Той самий продукт із кількох страв чи днів – ОДИН пункт із підсумованою
   кількістю.
`;

/** Системний промпт для клієнтів без клієнтського віднімання комори (як було до N2). */
export const SYSTEM = buildSystem(LEGACY_RULES);
/** Системний промпт для клієнтів із `pantryHandledByClient: true`. */
export const SYSTEM_CLIENT_PANTRY = buildSystem(CLIENT_PANTRY_RULES);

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
- Рахуй потребу як ТОЧНУ суму кількостей із плану по всіх днях; не додавай запас і не округлюй угору. Якщо кількість продукту в плані не вказана, оціни ОДНУ типову порцію на прийом на одну людину і напиши орієнтовну кількість у quantity з одиницею (г, мл, шт, уп).
- Включай лише продукти, що є в плані.`;

const WEEK_PLAN_LEGACY_TAIL = `
- Від потреби відніми кількість із комори. Не повертай порожній список, поки в коморі немає продуктів із цих страв.`;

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

/**
 * Легка нормалізація кількості від моделі: без «~»/«приблизно», пояснення в
 * дужках зрізається, діапазон «3-4 шт» → верхня межа («4 шт»). Решту форм
 * («пів кіло», «1 уп», «2 пучки», «за смаком») лишаємо як є: клієнт на
 * нерозбірній кількості просто не віднімає комору.
 */
export function normalizeQuantity(quantity: string): string {
  let q = quantity
    .replace(/\([^)]*\)/g, " ")
    .replace(/[~≈]/g, " ")
    .replace(/(^|\s)(приблизно|прибл\.?|близько|орієнтовно)(?=\s|$)/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
  q = q.replace(
    /^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?=\s|$)/,
    (_m, _lo: string, hi: string) => hi,
  );
  return q.trim();
}

/** Джерело — тижневий план (немає рецептів, є дні з прийомами). */
export function isWeekPlanSource(input: ShoppingListInput): boolean {
  const { recipes, weekPlan } = input;
  if (Array.isArray(recipes) && recipes.length > 0) return false;
  return (
    Array.isArray(weekPlan?.days) &&
    weekPlan.days.some((d) => Array.isArray(d?.meals) && d.meals.length > 0)
  );
}

export function buildShoppingListPrompt(input: ShoppingListInput): {
  system: string;
  user: string;
} {
  // З `pantryHandledByClient` комору віднімає клієнт
  // (`applyPantryToShoppingList`): у промпт вона не йде, модель віддає повну
  // потребу. Без прапорця (мобільний, старий бандл) діє попередня поведінка.
  const { recipes, weekPlan, locale, pantryItems, pantryHandledByClient } =
    input;
  const pantrySec = pantryHandledByClient
    ? pantryNamesBlock(pantryItems)
    : `${pantryPromptSection({
        pantry: pantryItems,
        preset: "shoppingList",
        label: "Що вже є в коморі (НЕ додавай до списку покупок)",
      })}\n\n`;
  const loc = String(locale || "uk-UA");
  let fromWeekPlan = false;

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

${pantrySec}Страви / рецепти з яких треба скласти список покупок:
${ingredientsList}
${
  fromWeekPlan
    ? `\n${WEEK_PLAN_RULES}${pantryHandledByClient ? "" : WEEK_PLAN_LEGACY_TAIL}\n`
    : ""
}
${
  pantryHandledByClient
    ? "Склади повний список покупок на весь період із кількостями, згрупуй за категоріями."
    : "Склади список покупок, виключи все що вже є в коморі, згрупуй за категоріями."
}`;

  return {
    system: pantryHandledByClient ? SYSTEM_CLIENT_PANTRY : SYSTEM,
    user: prompt,
  };
}

/**
 * Стеля відповіді. Тижневий план із кількостями в кожному прийомі (з
 * 2026-11-30, #1751) дає повну потребу на 57-69 позицій: замір 2026-12-14 на
 * `gemini-3.5-flash-lite` (16 прогонів) показав 2124-2846 токенів виводу.
 * Стара стеля 1200 обрізала JSON посередині в 4 з 4 прогонів, і людина бачила
 * «не зміг розібрати відповідь». 4000 як у тижневого плану; платимо лише за
 * фактично згенероване.
 */
export const SHOPPING_LIST_MAX_TOKENS = 4000;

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
    maxTokens: SHOPPING_LIST_MAX_TOKENS,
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

  if (isMaxTokensCut(result.raw)) {
    // Без тексту моделі (Hard Rule #21): лише факт обрізання і розмір.
    logger.warn({
      msg: "ai_output_truncated",
      endpoint: "shopping-list",
      maxTokens: SHOPPING_LIST_MAX_TOKENS,
      outputTokens: result.usage?.outputTokens ?? null,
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

  const weekSource = isWeekPlanSource(input);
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
      const name = clipText(catRec["name"]) || L.other;
      const rawItems = Array.isArray(catRec["items"])
        ? (catRec["items"] as unknown[])
        : [];
      const items = rawItems
        .map((item): ShoppingItem | null => {
          if (!item || typeof item !== "object") return null;
          const itemRec = item as Record<string, unknown>;
          const itemName = clipText(itemRec["name"]);
          if (!itemName) return null;
          // Для тижневого плану позиція з ПОРОЖНЬОЮ кількістю — дефект
          // відповіді (D4/N2). Форму кількості не перевіряємо: «пів кіло»,
          // «1 уп», «за смаком» легітимні, клієнт їх просто не віднімає.
          const quantity = normalizeQuantity(clipText(itemRec["quantity"]));
          if (weekSource && !quantity) return null;
          const key = normalize(itemName);
          if (seenNames.has(key)) return null;
          seenNames.add(key);
          return {
            id: `si_${Date.now()}_${crypto.randomUUID()}`,
            name: itemName,
            quantity,
            note: clipText(itemRec["note"]),
            checked: false,
          };
        })
        .filter((v): v is ShoppingItem => Boolean(v));
      if (items.length === 0) return null;
      return { name, items };
    })
    .filter((v): v is ShoppingCategory => Boolean(v));

  // З `pantryHandledByClient` модель віддає ПОВНУ потребу, тож порожня
  // відповідь при непорожньому вході — завжди збій моделі (502 AI_BAD_OUTPUT,
  // квота повертається). Без прапорця (мобільний, старий бандл) модель сама
  // віднімає комору, і порожній список при непорожній коморі — законне «усе
  // вдома» (200); при порожній коморі це збій, як і раніше.
  if (
    categories.length === 0 &&
    shoppingInputHasContent(input) &&
    (input.pantryHandledByClient || (input.pantryItems?.length ?? 0) === 0)
  ) {
    throw makeAiBadOutputError(res, "shopping-list");
  }

  if (weekSource) {
    const over = countOverestimatedItems(input, categories);
    if (over > 0) {
      // Лише кількість розбіжностей, без назв і тексту (Hard Rule #21).
      logger.info({
        msg: "shopping_list_overestimate",
        overestimatedItems: over,
      });
    }
  }

  // `rawText` лишається в контракті, але веб його не читає: `null`.
  res.status(200).json({ categories, rawText: null });
}

const GRAMS_RE =
  /([\p{L}][\p{L}'ʼ-]{2,}(?:\s+[\p{L}][\p{L}'ʼ-]{2,})?)\s+(\d+(?:[.,]\d+)?)\s*(кг|г|гр)(?![\p{L}])/giu;

function rootOf(word: string): string {
  const w = word.toLowerCase();
  return w.slice(0, Math.max(3, w.length - 2));
}

function toGrams(q: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*(кг|г|гр)(?![\p{L}])/iu.exec(q.trim());
  if (!m) return null;
  const v = Number((m[1] ?? "").replace(",", "."));
  return /^кг$/i.test(m[2] ?? "") ? v * 1000 : v;
}

/**
 * Скільки позицій модель завищила більш ніж у 1,5 раза проти суми явних
 * кількостей у грамах із плану («назва N г»). Дешева евристика за кореном
 * головного слова; незіставлене пропускаємо. Не привід для 502, лише лог.
 */
export function countOverestimatedItems(
  input: ShoppingListInput,
  categories: readonly ShoppingCategory[],
): number {
  const sums = new Map<string, number>();
  for (const d of input.weekPlan?.days ?? []) {
    for (const meal of d?.meals ?? []) {
      for (const m of meal.matchAll(GRAMS_RE)) {
        const words = (m[1] ?? "").split(/\s+/);
        const head = words[words.length - 1] ?? "";
        const grams = toGrams(`${m[2]} ${m[3]}`);
        if (grams == null) continue;
        const key = rootOf(head);
        sums.set(key, (sums.get(key) ?? 0) + grams);
      }
    }
  }
  let over = 0;
  for (const cat of categories) {
    for (const item of cat.items) {
      const grams = toGrams(item.quantity);
      if (grams == null) continue;
      const key = rootOf(item.name.split(/\s+/)[0] ?? "");
      const planned = sums.get(key);
      if (planned && grams > planned * 1.5) over++;
    }
  }
  return over;
}
