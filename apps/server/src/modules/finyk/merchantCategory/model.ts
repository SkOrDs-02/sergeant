/**
 * Виклик моделі для кроку 5 каскаду категорій Фініка (спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2).
 *
 * Модель отримує ОПИС мерчанта (як його дав банк, з маскуванням PII) і MCC,
 * повертає рівно один id з переліку, впевненість і коротку причину. Відповідь
 * поза переліком відкидається. «other» це чесне «не знаю», і воно теж
 * кешується: інакше той самий непрозорий опис питали б щоразу.
 *
 * `reason` і `raw` НЕДОВІРЕНІ: їх породжує модель з тексту, який прийшов від
 * банку чи людини. Вони лежать у `model_response` лише для ревʼю людиною,
 * клієнту не віддаються і в наступні промпти не підставляються.
 *
 * Приватність: у модель їде лише опис і MCC. Ні користувача, ні суми, ні
 * дати; `userId` в `invokeLLM` свідомо не передається.
 */
import { MCC_CATEGORIES } from "@sergeant/finyk-domain/constants";
import {
  isMerchantModelCategoryId,
  MERCHANT_MODEL_CATEGORY_IDS,
} from "@sergeant/finyk-domain/lib";
import { env } from "../../../env/env.js";
import { extractJsonFromText } from "../../../http/jsonSafe.js";
import { getLLMProvider, invokeLLM } from "../../../lib/llm/provider.js";
import { maskPii } from "../../../lib/pii-mask.js";
import { JSON_TEXT_STYLE_RULE } from "../../../lib/prompt-builders.js";

/** Зміна промпту піднімає число: ревʼю може вибірково перепитати старі. */
export const MERCHANT_CATEGORY_PROMPT_VERSION = 1;

const MODEL_TIMEOUT_MS = 15_000;
/**
 * Запас на обовʼязкові міркування `gemini-3.5-flash-lite` (дефолт
 * `OPENROUTER_READONLY_MODEL`): шляхи цієї моделі не шлють `reasoning`.
 */
const MODEL_MAX_TOKENS = 400;
const RAW_TEXT_MAX = 600;
const REASON_MAX = 200;

const LABELS = new Map(MCC_CATEGORIES.map((c) => [c.id, c.label]));

const CATEGORY_LIST = MERCHANT_MODEL_CATEGORY_IDS.map(
  (id) => `- ${id}: ${LABELS.get(id) ?? id}`,
).join("\n");

export const MERCHANT_CATEGORY_SYSTEM = `Ти визначаєш категорію витрати за назвою продавця з української банківської виписки.
Поверни ТІЛЬКИ валідний JSON без markdown і без додаткового тексту.
${JSON_TEXT_STYLE_RULE}

Формат JSON:
{"category": string, "confidence": number, "reason": string}

Поле "category" бери ЛИШЕ з цього переліку, дослівно як id, або "other":
${CATEGORY_LIST}

Правила:
- Назва продавця важливіша за MCC: MCC часто ставить еквайр, а не сам продавець.
- health лише для здоровʼя людини: аптека, клініка, лабораторія, оптика, стоматологія. Ветеринарна клініка й зоотовари це pets.
- Переказ людині, зняття готівки, поповнення рахунку чи банки, повернення боргу: "other".
- Якщо назва непрозора (абревіатура, номер терміналу, імʼя ФОП без підказки про товар) і ти не впізнаєш продавця, відповідай "other".
- "confidence" це число від 0 до 1: наскільки назва справді визначає категорію. Здогад без упізнаного продавця це 0.5 або менше.
- "reason" це одне коротке речення українською.`;

export type MerchantModelFailure =
  /** Нема ключа, ліміт, таймаут, збій шлюзу: не кешуємо, повторимо пізніше. */
  | "unavailable"
  /** Не JSON або без поля категорії. */
  | "bad_output"
  /** Категорія поза переліком. */
  | "out_of_catalog";

export type MerchantModelAnswer =
  | {
      ok: true;
      categoryId: string;
      confidence: number;
      audit: Record<string, unknown>;
    }
  | { ok: false; failure: MerchantModelFailure };

/** Розібрати відповідь моделі. Усе поза контрактом це відмова, не здогад. */
export function parseMerchantModelAnswer(
  text: string,
  model: string,
): MerchantModelAnswer {
  const parsed = extractJsonFromText(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, failure: "bad_output" };
  }
  const obj = parsed as Record<string, unknown>;
  const category = obj["category"];
  if (typeof category !== "string") {
    return { ok: false, failure: "bad_output" };
  }
  if (category !== "other" && !isMerchantModelCategoryId(category)) {
    return { ok: false, failure: "out_of_catalog" };
  }
  const raw = obj["confidence"];
  const confidence =
    typeof raw === "number" && Number.isFinite(raw)
      ? Math.min(1, Math.max(0, raw))
      : 0;
  const reason =
    typeof obj["reason"] === "string"
      ? obj["reason"].trim().slice(0, REASON_MAX)
      : "";
  return {
    ok: true,
    categoryId: category,
    confidence,
    audit: {
      model,
      promptVersion: MERCHANT_CATEGORY_PROMPT_VERSION,
      category,
      confidence,
      reason,
      raw: text.trim().slice(0, RAW_TEXT_MAX),
    },
  };
}

/**
 * Модель, що відповідає насправді (для аудиту): на OpenRouter спершу
 * `OPENROUTER_READONLY_MODEL`, далі глобальний `OPENROUTER_MODEL` (як у
 * `getLLMProvider`), інакше `CLASSIFY_MODEL`.
 */
export function merchantAuditModelName(cfg: {
  provider: string;
  openrouterReadonlyModel?: string | undefined;
  openrouterModel?: string | undefined;
  classifyModel: string;
}): string {
  if (cfg.provider === "openrouter") {
    return (
      cfg.openrouterReadonlyModel || cfg.openrouterModel || cfg.classifyModel
    );
  }
  return cfg.classifyModel;
}

/**
 * Чи дотягнеться виклик до реальної моделі. Власна перевірка, бо
 * `providerUpstreamReady` для `stub` каже `true`, а заглушка дала б
 * «other» для всіх і отруїла кеш.
 */
export function merchantCategoryModelReady(): boolean {
  const provider = env.LLM_READONLY_PROVIDER;
  if (provider === "stub") return false;
  if (provider === "openrouter") return Boolean(env.OPENROUTER_API_KEY);
  return Boolean(env.ANTHROPIC_API_KEY);
}

export interface MerchantModelQuestion {
  /** Опис, як його дав банк (перший, що трапився для цього ключа). */
  description: string;
  mcc: number | null;
}

export function buildMerchantUserMessage(q: MerchantModelQuestion): string {
  const mcc = q.mcc && q.mcc > 0 ? String(q.mcc) : "невідомий";
  return `Продавець: ${maskPii(q.description)}\nMCC: ${mcc}`;
}

export async function askModelForMerchantCategory(
  q: MerchantModelQuestion,
): Promise<MerchantModelAnswer> {
  if (!merchantCategoryModelReady()) {
    return { ok: false, failure: "unavailable" };
  }
  const provider = getLLMProvider({
    provider: env.LLM_READONLY_PROVIDER,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    openrouterModel: env.OPENROUTER_READONLY_MODEL,
  });
  const model = merchantAuditModelName({
    provider: env.LLM_READONLY_PROVIDER,
    openrouterReadonlyModel: env.OPENROUTER_READONLY_MODEL,
    openrouterModel: env.OPENROUTER_MODEL,
    classifyModel: env.CLASSIFY_MODEL,
  });
  const result = await invokeLLM(provider, {
    model: env.CLASSIFY_MODEL,
    maxTokens: MODEL_MAX_TOKENS,
    temperature: 0,
    system: MERCHANT_CATEGORY_SYSTEM,
    messages: [{ role: "user", content: buildMerchantUserMessage(q) }],
    timeoutMs: MODEL_TIMEOUT_MS,
    endpoint: "finyk-merchant-category",
  });
  if (!result.ok) return { ok: false, failure: "unavailable" };
  return parseMerchantModelAnswer(result.text, model);
}
