/**
 * Виклик моделі для фази Б категоризації комори (спека
 * `docs/work/specs/pantry-categorization-ai.md`, §5-§7).
 *
 * Контракт вужчий за вільний текст: модель отримує НАЗВУ товару й перелік
 * категорій каталогу, повертає рівно один id, впевненість і коротку причину.
 * Відповідь поза переліком відкидається (`out_of_catalog`) і в кеш не йде.
 * Модель не вигадує категорій і не вигадує продуктів. Причина не показується
 * користувачу: вона лежить у `model_response` для ревʼю кураторства.
 *
 * Приватність (§7): у модель їде ЛИШЕ назва. Ані користувача, ані решти
 * чека, ані кількості; `userId` в `invokeLLM` свідомо не передається.
 */
import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";
import { env } from "../../env/env.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { getLLMProvider, invokeLLM } from "../../lib/llm/provider.js";
import { JSON_TEXT_STYLE_RULE } from "../../lib/prompt-builders.js";

export type CategoryId = keyof typeof PANTRY_CATEGORY_LABELS;

const CATEGORY_IDS = Object.keys(PANTRY_CATEGORY_LABELS) as CategoryId[];

/** Модель обмежена: назва товару коротка, відповідь це один малий JSON. */
const MODEL_TIMEOUT_MS = 15_000;
const MODEL_MAX_TOKENS = 150;
/** Стеля сирого тексту відповіді, що лягає в аудит. */
const RAW_TEXT_MAX = 600;
const REASON_MAX = 200;

const CATEGORY_LIST = CATEGORY_IDS.map(
  (id) => `- ${id}: ${PANTRY_CATEGORY_LABELS[id]}`,
).join("\n");

/**
 * Рівно той системний промпт, що їде в модель. Категорія залежить від того,
 * що це за товар у магазині, а не з чого його зроблено: «слойка з індичкою»
 * це випічка, не мʼясо; «салат з тунцем» це салат, не риба.
 */
export const PANTRY_CATEGORY_SYSTEM = `Ти визначаєш категорію товару з української комори або чека.
Поверни ТІЛЬКИ валідний JSON без markdown і без додаткового тексту.
${JSON_TEXT_STYLE_RULE}

Формат JSON:
{"category": string, "confidence": number, "reason": string}

Поле "category" бери ЛИШЕ з цього переліку, дослівно як id; нових id не вигадуй:
${CATEGORY_LIST}

Правила:
- Категорія залежить від того, що це за товар у магазині, а не з чого його зроблено. Страва чи виріб, названі за начинкою, належать до страви чи виробу: слойка з індичкою це готова кулінарія, а не мʼясо; салат з тунцем це готова кулінарія, а не риба.
- Стан обробки важливіший за сировину: мариновані чи консервовані овочі, риба й бобові це консерви.
- Якщо назва не є їжею чи напоєм, або ти не можеш визначити категорію, відповідай "other".
- "confidence" це число від 0 до 1: наскільки назва справді визначає категорію. Назва без сенсу це 0.3 або менше.
- "reason" це одне коротке речення українською, чому саме ця категорія.`;

export type ModelFailure =
  /** Нема ключа, ліміт, таймаут, збій шлюзу: у кеш не пишемо, повторимо пізніше. */
  | "unavailable"
  /** Не JSON або без поля категорії. */
  | "bad_output"
  /** Категорія поза переліком каталогу: відкидаємо. */
  | "out_of_catalog";

export type ModelAnswer =
  | {
      ok: true;
      categoryId: CategoryId;
      /** Сира відповідь для `model_response` (аудит кураторства). */
      audit: Record<string, unknown>;
    }
  | { ok: false; failure: ModelFailure };

function isCategoryId(value: unknown): value is CategoryId {
  return (
    typeof value === "string" &&
    (CATEGORY_IDS as readonly string[]).includes(value)
  );
}

/**
 * Розібрати текст відповіді моделі. Чиста функція: усе, що не відповідає
 * контракту, стає відмовою, а не здогадом.
 */
export function parseModelAnswer(text: string, model: string): ModelAnswer {
  const parsed = extractJsonFromText(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, failure: "bad_output" };
  }
  const obj = parsed as Record<string, unknown>;
  const category = obj["category"];
  if (typeof category !== "string") {
    return { ok: false, failure: "bad_output" };
  }
  if (!isCategoryId(category)) {
    return { ok: false, failure: "out_of_catalog" };
  }
  const rawConfidence = obj["confidence"];
  const confidence =
    typeof rawConfidence === "number" && Number.isFinite(rawConfidence)
      ? Math.min(1, Math.max(0, rawConfidence))
      : null;
  const reason =
    typeof obj["reason"] === "string"
      ? obj["reason"].trim().slice(0, REASON_MAX)
      : "";
  return {
    ok: true,
    categoryId: category,
    audit: {
      model,
      category,
      confidence,
      reason,
      raw: text.trim().slice(0, RAW_TEXT_MAX),
    },
  };
}

/** Чи дотягнеться виклик до реальної моделі (не заглушки без ключа). */
export function pantryCategoryModelReady(): boolean {
  const provider = env.LLM_NUTRITION_PROVIDER;
  if (provider === "stub") return false;
  if (provider === "openrouter") return Boolean(env.OPENROUTER_API_KEY);
  return Boolean(env.ANTHROPIC_API_KEY);
}

/**
 * Спитати модель про одну назву. Недоступність, ліміт, таймаут і помилка
 * шлюзу дають `unavailable` (§6: позиція лишається на детермінованій
 * категорії, у кеш нічого не пишемо).
 */
export async function askModelForCategory(
  nameNorm: string,
): Promise<ModelAnswer> {
  if (!pantryCategoryModelReady()) {
    return { ok: false, failure: "unavailable" };
  }
  const provider = getLLMProvider({
    provider: env.LLM_NUTRITION_PROVIDER,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    openrouterModel: env.OPENROUTER_NUTRITION_MODEL,
  });
  const model = env.OPENROUTER_NUTRITION_MODEL || env.NUTRITION_MODEL;
  const result = await invokeLLM(provider, {
    model: env.NUTRITION_MODEL,
    maxTokens: MODEL_MAX_TOKENS,
    temperature: 0,
    system: PANTRY_CATEGORY_SYSTEM,
    messages: [{ role: "user", content: `Товар: ${nameNorm}` }],
    timeoutMs: MODEL_TIMEOUT_MS,
    endpoint: "pantry-category",
  });
  if (!result.ok) return { ok: false, failure: "unavailable" };
  return parseModelAnswer(result.text, model);
}
