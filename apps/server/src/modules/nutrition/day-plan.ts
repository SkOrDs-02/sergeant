import type { Request, Response } from "express";
import type { z } from "zod";
import type { PantryMode } from "@sergeant/shared";
import { LLM_MACRO_LIMITS } from "@sergeant/shared";
import { LLM_BOUNDS, clipText } from "../../lib/nutritionResponse.js";
import { clipPlanText } from "../../lib/planText.js";
import { env } from "../../env/env.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { parseBody } from "../../http/validate.js";
import { DayPlanSchema } from "../../http/schemas.js";
import { makeAiProviderError } from "../../obs/errors.js";
import { getLLMProvider, invokeLLM } from "../../lib/llm/provider.js";
import {
  JSON_TEXT_STYLE_RULE,
  dayPlanEquipmentPrompt,
  equipmentPromptSection,
  pantryPromptSection,
  resolveEquipment,
  resolvePantryMode,
  type ResolvedEquipment,
} from "../../lib/prompt-builders.js";
import {
  normalizeMealEquipment,
  type PlanMealEquipment,
} from "../../lib/equipmentNormalize.js";
import { NUTRITION_AI_TIMEOUTS_MS } from "./timeouts.js";

import { ADVICE_BOUNDARY_RULE } from "../../lib/adviceBoundary.js";
import { isParsedJson, makeAiBadOutputError } from "./aiOutput.js";
import { abortOnClientClose } from "../../http/clientAbort.js";
import { logger } from "../../obs/logger.js";

export type DayPlanInput = z.infer<typeof DayPlanSchema>;

type WithAnthropicKey = Request & {
  anthropicKey?: string;
  user?: { id: string };
};

type MealType = "breakfast" | "lunch" | "dinner" | "snack";

interface PlanMeal {
  type: MealType;
  label: string;
  name: string;
  description: string;
  ingredients: string[];
  kcal: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  /** Лише коли запит ніс техніку. */
  equipment?: PlanMealEquipment | null;
}

interface NormalizedDayPlan {
  meals: PlanMeal[];
  totalKcal: number | null;
  totalProtein_g: number | null;
  totalFat_g: number | null;
  totalCarbs_g: number | null;
  note: string;
}

/**
 * Правило комори в system-промпті. Раніше тут беззастережно стояло
 * «Намагайся використовувати продукти з наявного списку (pantry)» – і саме
 * воно перекривало вибір користувача «не враховувати комору», навіть коли б
 * той вибір доїхав до сервера.
 */
const PANTRY_RULE: Record<PantryMode, string> = {
  prefer:
    "- Намагайся використовувати продукти з наявного списку (pantry), але за потреби для повноцінного плану можна додати звичайні доступні продукти поза списком",
  only: "- Використовуй ТІЛЬКИ продукти з наявного списку (pantry) плюс сіль, олію, воду й базові спеції. Якщо продуктів не вистачає на повний день – поверни менше прийомів або повтори простий варіант і поясни це в note; відсутніх продуктів не додавай",
  ignore:
    "- Комору НЕ враховуй: складай план вільно, з будь-яких доступних у магазині продуктів. Списку наявного тобі не передано – не вигадуй його вміст",
};

export function buildDayPlanSystem(
  mode: PantryMode = "prefer",
  equipment: ResolvedEquipment | null = null,
): string {
  const eq = dayPlanEquipmentPrompt(equipment);
  return `Ти нутріціолог і шеф-кухар. Відповідай ТІЛЬКИ українською. Пиши лише українською: яйця, а не яйца.

${ADVICE_BOUNDARY_RULE}
Поверни ТІЛЬКИ валідний JSON без markdown і без додаткового тексту.
${JSON_TEXT_STYLE_RULE}

Формат JSON:
{
  "meals": [
    {
      "type": "breakfast"|"lunch"|"dinner"|"snack",
      "label": string,
      "name": string,
      "description": string,
      "ingredients": string[],
      "kcal": number|null,
      "protein_g": number|null,
      "fat_g": number|null,
      "carbs_g": number|null${eq.jsonField}
    }
  ],
  "totalKcal": number|null,
  "totalProtein_g": number|null,
  "totalFat_g": number|null,
  "totalCarbs_g": number|null,
  "note": string
}

Правила:
- Сніданок (breakfast), обід (lunch), вечеря (dinner), і 1-2 перекуси (snack)
${PANTRY_RULE[mode]}${eq.rule}
- Загальні макроси мають максимально відповідати цільовим значенням: кожен з білків, жирів і вуглеводів тримай у межах ±10% його цілі. Не добирай калорії одним макро за рахунок іншого
- Арифметика: ккал = 4×білки + 9×жири + 4×вуглеводи. Приклад для цілі 2000 ккал, Б 120, Ж 67, В 220: сніданок 450 ккал (Б 25, Ж 15, В 60), обід 650 (Б 45, Ж 22, В 70), вечеря 600 (Б 40, Ж 20, В 55), перекуси 300 (Б 10, Ж 10, В 35): разом Б 120, Ж 67, В 220, 4×120 + 9×67 + 4×220 = 1963 ≈ 2000. Жири найчастіше недобирають: додавай олію, горіхи, жирніший сир, авокадо, жирну рибу
- "note" описує план (з чого складається день), а не оцінює його: без «добре», «чудово», «хороший бонус» і порівнянь із ціллю
- description – 1-2 рядки опису страви
- ingredients – список ключових інгредієнтів з кількостями
- Якщо цільові макроси не задані – пропонуй збалансоване харчування ~2000 ккал`;
}

/** Дефолтний system-промпт (`prefer`) – сумісність зі старими імпортами. */
export const SYSTEM = buildDayPlanSystem("prefer");

/**
 * Число від моделі в [0, max], інакше `null`: від'ємні й завеликі значення
 * відкидаються (не обрізаються), `""` і `null` теж `null` (а не 0).
 */
function numOrNull(v: unknown, max: number): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

const kcalOrNull = (v: unknown) => numOrNull(v, LLM_MACRO_LIMITS.kcalMax);
const gramsOrNull = (v: unknown) => numOrNull(v, LLM_MACRO_LIMITS.gramsMax);

/**
 * Підсумок по прийомах, які РЕАЛЬНО лишились у плані.
 *
 * AI-DANGER: тотали приходять від моделі окремим полем, і довіряти їм
 * не можна з двох причин. Перша: модель помиляється в арифметиці –
 * прогін 2026-09-01 дав прийоми на 166 г вуглеводів при заявлених 171.
 * Друга, гірша: `meals` обрізається до шести, тож на довшій видачі
 * тотали лишились би від усіх прийомів, включно з викинутими, і план
 * показував би калорії, яких у ньому немає.
 *
 * Рахуємо самі лише коли КОЖЕН прийом несе це число: одна дірка в
 * макросі зробила б суму заниженою, тож тоді `null` (число моделі
 * більше не підставляємо: воно включає обрізані прийоми).
 */
function sumMeals(meals: PlanMeal[], key: keyof PlanMeal): number | null {
  if (meals.length === 0) return null;
  let total = 0;
  for (const meal of meals) {
    const v = meal[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    total += v;
  }
  return Math.round(total * 10) / 10;
}

function normalizeDayPlan(
  parsed: unknown,
  equipment: ResolvedEquipment | null = null,
): NormalizedDayPlan {
  const obj =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  const meals = Array.isArray(obj["meals"]) ? (obj["meals"] as unknown[]) : [];
  const validTypes: MealType[] = ["breakfast", "lunch", "dinner", "snack"];
  const typeLabels: Record<MealType, string> = {
    breakfast: "Сніданок",
    lunch: "Обід",
    dinner: "Вечеря",
    snack: "Перекус",
  };
  const normalizedMeals = meals
    .map((m): PlanMeal | null => {
      if (!m || typeof m !== "object") return null;
      const rec = m as Record<string, unknown>;
      const type: MealType = validTypes.includes(rec["type"] as MealType)
        ? (rec["type"] as MealType)
        : "snack";
      return {
        type,
        label: clipPlanText(rec["label"]) || typeLabels[type],
        name: clipPlanText(rec["name"]),
        description: clipPlanText(rec["description"], LLM_BOUNDS.longText),
        ingredients: Array.isArray(rec["ingredients"])
          ? (rec["ingredients"] as unknown[])
              .map((x) => clipPlanText(x))
              .filter(Boolean)
              .slice(0, 40)
          : [],
        kcal: kcalOrNull(rec["kcal"]),
        protein_g: gramsOrNull(rec["protein_g"]),
        fat_g: gramsOrNull(rec["fat_g"]),
        carbs_g: gramsOrNull(rec["carbs_g"]),
        ...(equipment
          ? { equipment: normalizeMealEquipment(rec["equipment"], equipment) }
          : {}),
      };
    })
    .filter((v): v is PlanMeal => Boolean(v))
    .slice(0, 6);

  return {
    meals: normalizedMeals,
    // Тотали лише з прийомів, які реально лишились у плані. Окремі
    // `totalKcal`/… від моделі не беремо навіть як запасний варіант: вони
    // рахуються по ВСІХ прийомах, включно з обрізаними (`slice(0, 6)`), і
    // давали б калорії, яких у плані немає. Немає повного набору чисел у
    // прийомах -> `null`, а не вигадана сума.
    totalKcal: sumMeals(normalizedMeals, "kcal"),
    totalProtein_g: sumMeals(normalizedMeals, "protein_g"),
    totalFat_g: sumMeals(normalizedMeals, "fat_g"),
    totalCarbs_g: sumMeals(normalizedMeals, "carbs_g"),
    note: clipPlanText(obj["note"], LLM_BOUNDS.longText),
  };
}

/** Відхилення плану від цілей, понад яке пробуємо ОДНУ повторну спробу. */
export const MACRO_RETRY_DEVIATION = 0.25;
/** Повторна спроба лише якщо на неї лишається стільки мс бюджету. */
const MIN_RETRY_BUDGET_MS = 8_000;

interface ResolvedTargets {
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
}

function resolveTargets(targets: DayPlanInput["targets"]): ResolvedTargets {
  const tgt = targets || {};
  const n = (v: unknown): number | null => (v != null ? Number(v) : null);
  return {
    kcal: n(tgt.kcal),
    protein: n(tgt.protein_g),
    fat: n(tgt.fat_g),
    carbs: n(tgt.carbs_g),
  };
}

/**
 * Найбільше відносне відхилення плану від заданих цілей (ккал і Б/Ж/В).
 * `null`, коли порівнювати нічого (цілей немає чи в плані немає сум).
 */
export function planMacroDeviation(
  plan: NormalizedDayPlan,
  t: ResolvedTargets,
): { worst: number; lines: string[] } | null {
  const pairs: Array<[string, number | null, number | null, string]> = [
    ["ккал", plan.totalKcal, t.kcal, ""],
    ["білки", plan.totalProtein_g, t.protein, " г"],
    ["жири", plan.totalFat_g, t.fat, " г"],
    ["вуглеводи", plan.totalCarbs_g, t.carbs, " г"],
  ];
  let worst = 0;
  let compared = false;
  const lines: string[] = [];
  for (const [label, total, target, unit] of pairs) {
    if (total == null || target == null || !(target > 0)) continue;
    compared = true;
    const dev = Math.abs(total - target) / target;
    worst = Math.max(worst, dev);
    if (dev > 0.1) {
      const diff = Math.round(Math.abs(total - target));
      const low = total < target;
      const hint = !low
        ? "зменш"
        : label === "жири"
          ? "добери олією, горіхами, жирнішим сиром, авокадо, жирною рибою (1 г жиру = 9 ккал)"
          : label === "ккал"
            ? "додай порції чи калорійніші продукти"
            : "добери продуктами з цим макро (1 г = 4 ккал)";
      lines.push(
        `${label}: у плані ${Math.round(total)}${unit}, ціль ${target}${unit} (${low ? "бракує" : "забагато"} ${diff}${unit || " ккал"}; ${hint})`,
      );
    }
  }
  return compared ? { worst, lines } : null;
}

/** Назви наявних страв для заміни однієї: нова не повторює жодну (V1). */
function existingBlock(existing: readonly string[] | undefined): string {
  const names = (existing ?? []).map((n) => clipText(n)).filter(Boolean);
  if (names.length === 0) return "";
  return `\nУ плані вже є: ${names.map((n) => `«${n}»`).join(", ")}. Нова страва не повторює жодну з них і не схожа на них за основним продуктом.`;
}

/** Макро замінюваної страви: нова закриває приблизно те саме (L4). */
function replaceBlock(m: DayPlanInput["replaceMeal"]): string {
  if (!m) return "";
  const parts: string[] = [];
  if (m.kcal != null) parts.push(`${Math.round(m.kcal)} ккал`);
  if (m.protein_g != null) parts.push(`білки ${Math.round(m.protein_g)} г`);
  if (m.fat_g != null) parts.push(`жири ${Math.round(m.fat_g)} г`);
  if (m.carbs_g != null) parts.push(`вуглеводи ${Math.round(m.carbs_g)} г`);
  if (parts.length === 0) return "";
  return `\nСтрава, яку замінюють, мала ${parts.join(", ")}. Нова страва має мати приблизно ті самі значення (±10%), щоб решта плану лишилась у балансі.`;
}

/**
 * Промпт денного плану – рівно той, що йде в прод (винесено заради стенду
 * `scripts/eval/pipelines.nutrition.ts`).
 */
export function buildDayPlanPrompt(input: DayPlanInput): {
  system: string;
  user: string;
} {
  const {
    pantry: pantryIn,
    pantryMode,
    targets,
    regenerateMealType,
    existingMeals,
    replaceMeal,
    locale,
  } = input;
  const equipment = resolveEquipment(input.equipment);
  const equipmentSec = equipmentPromptSection(equipment);
  const loc = String(locale || "uk-UA");
  // Один режим на весь запит – і в секцію комори, і в system-промпт.
  // `only` із порожньою коморою відсікає pantryPromptSection до виклику LLM.
  const mode: PantryMode = resolvePantryMode(pantryMode);

  const { kcal, protein, fat, carbs } = resolveTargets(targets);

  const pantrySec = pantryPromptSection({
    pantry: pantryIn,
    preset: "dayPlan",
    label:
      mode === "only"
        ? "Наявні продукти (тільки вони)"
        : "Наявні продукти (намагайся використовувати їх)",
    mode,
  });

  const targetsStr =
    kcal != null
      ? `Ціль ккал: ${kcal}. Білки: ${protein ?? "не задано"} г. Жири: ${fat ?? "не задано"} г. Вуглеводи: ${carbs ?? "не задано"} г.`
      : "Цілі не задані – запропонуй збалансоване харчування.";

  const regenStr = regenerateMealType
    ? `Потрібно перегенерувати ТІЛЬКИ прийом їжі типу: "${regenerateMealType}". Решту не включай.${existingBlock(existingMeals)}${replaceBlock(replaceMeal)}`
    : "Згенеруй повний план на день: сніданок, обід, вечеря, 1-2 перекуси.";

  const prompt = `Мова: ${loc}.
${targetsStr}

${pantrySec}
${equipmentSec ? `\n${equipmentSec}\n` : ""}
${regenStr}`;

  return { system: buildDayPlanSystem(mode, equipment), user: prompt };
}

/**
 * POST /api/nutrition/day-plan – згенерувати план харчування на день.
 * CORS / token / quota / rate-limit виставляє роутер.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const apiKey = (req as WithAnthropicKey).anthropicKey as string;
  const userId = (req as WithAnthropicKey).user?.id;

  const input = parseBody(DayPlanSchema, req);
  const prompt = buildDayPlanPrompt(input);
  const startedAt = Date.now();

  const provider = getLLMProvider({
    provider: env.LLM_NUTRITION_PROVIDER,
    anthropicApiKey: apiKey,
    openrouterModel: env.OPENROUTER_NUTRITION_MODEL,
  });
  const result = await invokeLLM(provider, {
    model: env.NUTRITION_MODEL,
    maxTokens: 1500,
    temperature: 0.3,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    timeoutMs: NUTRITION_AI_TIMEOUTS_MS.dayPlan,
    endpoint: "day-plan",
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
  // Обірваний / не-JSON вивід або план без жодного прийому: 502, квота
  // повертається (5xx refundable). Раніше це був 200 з порожнім планом.
  if (!isParsedJson(jsonParsed)) throw makeAiBadOutputError(res, "day-plan");
  const equipment = resolveEquipment(input.equipment);
  let plan = normalizeDayPlan(jsonParsed, equipment);
  if (plan.meals.length === 0) throw makeAiBadOutputError(res, "day-plan");

  // D6: план розійшовся з цілями більш ніж на 25% – ОДНА повторна спроба з
  // коротким коригуванням. Квота вже списана раз на запит (повторний виклик
  // її не чіпає), а бюджет таймауту спільний: на спробу йде лише залишок.
  // Часткова заміна однієї страви (`regenerateMealType`) цілі не порівнює.
  const targets = resolveTargets(input.targets);
  // Без цілі ккал промпт цілей не передає взагалі (`buildDayPlanPrompt`:
  // «Цілі не задані», навіть якщо Б/Ж/В є; це закріплено тестом), тож і
  // тримати модель не до чого: повтор вимагав би цілей, яких вона не бачила.
  const deviation =
    input.regenerateMealType || targets.kcal == null
      ? null
      : planMacroDeviation(plan, targets);
  const remainingMs =
    NUTRITION_AI_TIMEOUTS_MS.dayPlan - (Date.now() - startedAt);
  if (
    deviation &&
    deviation.worst > MACRO_RETRY_DEVIATION &&
    remainingMs >= MIN_RETRY_BUDGET_MS
  ) {
    try {
      const retry = await invokeLLM(provider, {
        model: env.NUTRITION_MODEL,
        maxTokens: 1500,
        temperature: 0.2,
        system: prompt.system,
        messages: [
          { role: "user", content: prompt.user },
          { role: "assistant", content: out },
          {
            role: "user",
            content: `План розійшовся з цілями: ${deviation.lines.join("; ")}. Перероби план так, щоб кожен макро був у межах ±10% цілі; перевір арифметику: ккал = 4×білки + 9×жири + 4×вуглеводи. Поверни той самий JSON.`,
          },
        ],
        timeoutMs: remainingMs,
        endpoint: "day-plan",
        signal: abortOnClientClose(res),
        ...(userId ? { userId } : {}),
      });
      if (retry?.ok) {
        const retried = normalizeDayPlan(
          extractJsonFromText(retry.text),
          equipment,
        );
        const retriedDev = planMacroDeviation(retried, targets);
        // Беремо другу відповідь, лише якщо вона справді ближча до цілей.
        const taken =
          retried.meals.length > 0 &&
          retriedDev != null &&
          retriedDev.worst < deviation.worst;
        if (taken) plan = retried;
        // Лише факт повтору і числа: без промптів і тексту моделі (Hard
        // Rule #21).
        logger.info({
          msg: "day_plan_macro_retry",
          deviationBeforePct: Math.round(deviation.worst * 100),
          deviationAfterPct:
            retriedDev != null ? Math.round(retriedDev.worst * 100) : null,
          retryTaken: taken,
        });
      }
    } catch {
      // Повторна спроба – best-effort: віддаємо те, що є.
      logger.info({
        msg: "day_plan_macro_retry",
        deviationBeforePct: Math.round(deviation.worst * 100),
        deviationAfterPct: null,
        retryTaken: false,
      });
    }
  }

  res.status(200).json({ plan, rawText: null });
}
