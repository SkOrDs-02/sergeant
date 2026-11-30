import type { Request, Response } from "express";
import type { z } from "zod";
import type { PantryMode, PlanMealEquipment } from "@sergeant/shared";
import { env } from "../../env/env.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { parseBody } from "../../http/validate.js";
import { WeekPlanSchema } from "../../http/schemas.js";
import { makeAiProviderError } from "../../obs/errors.js";
import { getLLMProvider, invokeLLM } from "../../lib/llm/provider.js";
import {
  JSON_TEXT_STYLE_RULE,
  equipmentPromptSection,
  pantryPromptSection,
  resolveEquipment,
  resolvePantryMode,
  weekPlanEquipmentPrompt,
  type ResolvedEquipment,
} from "../../lib/prompt-builders.js";
import {
  normalizeMealEquipment,
  normalizePlanEquipment,
} from "../../lib/equipmentNormalize.js";
import { fixMixedScript } from "../../lib/planText.js";
import { NUTRITION_AI_TIMEOUTS_MS } from "./timeouts.js";

import { ADVICE_BOUNDARY_RULE } from "../../lib/adviceBoundary.js";
import { isParsedJson, makeAiBadOutputError } from "./aiOutput.js";
import { abortOnClientClose } from "../../http/clientAbort.js";

export type WeekPlanInput = z.infer<typeof WeekPlanSchema>;

type WithAnthropicKey = Request & {
  anthropicKey?: string;
  user?: { id: string };
};

interface WeekDay {
  label: string;
  note: string;
  meals: string[];
  /**
   * Прилад страви `meals[i]`; лише коли запит ніс техніку. Паралельний
   * масив, бо `meals` лишається рядками (старі клієнти й список покупок).
   */
  mealEquipment?: (PlanMealEquipment | null)[];
}

interface NormalizedWeekPlan {
  days: WeekDay[];
  shoppingList: string[];
}

/**
 * Серверний ліміт документа плану в синку — 48 000 байтів. Тримаємо запас:
 * план, що не влізе, мовчки не синкався б (D4).
 */
const MAX_MEALS_PER_DAY = 6;
export const WEEK_PLAN_MAX_BYTES = 44_000;

const planBytes = (plan: NormalizedWeekPlan): number =>
  Buffer.byteLength(JSON.stringify(plan), "utf8");

/**
 * Обрізає план за сумарним розміром у байтах: спершу з дня з найбільшою
 * кількістю прийомів знімається останній прийом, потім нотатки. Звичайна
 * відповідь влазить із запасом, це страховка від найгіршого випадку.
 */
export function fitWeekPlanToBytes(
  plan: NormalizedWeekPlan,
  maxBytes: number = WEEK_PLAN_MAX_BYTES,
): NormalizedWeekPlan {
  while (planBytes(plan) > maxBytes) {
    const fattest = plan.days.reduce<WeekDay | null>(
      (best, d) => (!best || d.meals.length > best.meals.length ? d : best),
      null,
    );
    if (fattest && fattest.meals.length > 1) {
      fattest.meals.pop();
      fattest.mealEquipment?.pop();
      continue;
    }
    const withNote = plan.days.find((d) => d.note);
    if (withNote) {
      withNote.note = "";
      continue;
    }
    if (plan.days.length > 1) {
      plan.days.pop();
      continue;
    }
    break;
  }
  return plan;
}

function normalizeWeekPlan(
  parsed: unknown,
  equipment: ResolvedEquipment | null = null,
): NormalizedWeekPlan {
  const obj =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  const days = Array.isArray(obj["days"]) ? (obj["days"] as unknown[]) : [];
  return {
    days: days.slice(0, 7).map((d, i): WeekDay => {
      if (!d || typeof d !== "object")
        return { label: `День ${i + 1}`, note: "", meals: [] };
      const rec = d as Record<string, unknown>;
      const label = fixMixedScript(
        String(rec["label"] || `День ${i + 1}`).slice(0, 40),
      );
      const note = fixMixedScript(String(rec["note"] || "").slice(0, 500));
      const rawMeals = Array.isArray(rec["meals"])
        ? (rec["meals"] as unknown[]).slice(0, MAX_MEALS_PER_DAY)
        : [];
      const rawEquipment = Array.isArray(rec["mealEquipment"])
        ? (rec["mealEquipment"] as unknown[])
        : [];
      const meals: string[] = [];
      const mealEquipment: (PlanMealEquipment | null)[] = [];
      rawMeals.forEach((x, idx) => {
        const text = fixMixedScript(
          String(x || "")
            .trim()
            .slice(0, 400),
        );
        if (!text) return;
        meals.push(text);
        // Прилад іде за індексом страви: порожню страву знімаємо разом із ним.
        const ref = rawEquipment[idx];
        // Елемент: рядок (id чи підпис) або об'єкт `{id, label}` як у денному плані.
        let item: PlanMealEquipment | null = null;
        if (equipment) {
          if (typeof ref === "string") {
            item = normalizePlanEquipment(ref, null, equipment);
          } else if (ref && typeof ref === "object" && !Array.isArray(ref)) {
            item = normalizeMealEquipment(ref, equipment);
          }
        }
        mealEquipment.push(item);
      });
      return equipment
        ? { label, note, meals, mealEquipment }
        : { label, note, meals };
    }),
    // Список покупок має окремий явний сценарій у «Коморі». Тижневий план
    // більше не створює другий, неочікуваний список автоматично.
    shoppingList: [],
  };
}

/**
 * Правило комори в system-промпті.
 *
 * AI-CONTEXT: у `prefer`/`only` тут стоїть «не вигадуй інгредієнти поза
 * списком» – фактично жорстке обмеження коморою. Саме воно робило вибір
 * «не враховувати комору» невидимим: навіть порожній список читався як
 * «нічого поза ним не можна». Для `ignore` обмеження мусить зникнути разом
 * зі списком.
 */
const PANTRY_RULE: Record<PantryMode, string> = {
  prefer:
    "Віддавай перевагу продуктам зі списку, але за потреби можна додавати звичайні доступні продукти поза ним. Усі додані продукти називай прямо.",
  only: "Використовуй ТІЛЬКИ продукти зі списку – дозволено додати сіль, олію, воду й базові спеції. Якщо продуктів не вистачає на 7 різних днів – повторюй прості варіанти або лишай частину прийомів порожньою; відсутніх продуктів не додавай.",
  ignore:
    "Комору не враховуй: списку наявних продуктів тобі не передано, тож склади план вільно зі звичайних доступних продуктів. Не вигадуй, що є вдома.",
};

export function buildWeekPlanSystem(
  mode: PantryMode = "prefer",
  equipment: ResolvedEquipment | null = null,
): string {
  const eq = weekPlanEquipmentPrompt(equipment);
  return `Ти шеф-кухар і планувальник харчування. Відповідай ТІЛЬКИ українською. Пиши лише українською: яйця, а не яйца.

${ADVICE_BOUNDARY_RULE}
Поверни ТІЛЬКИ валідний JSON без markdown.
${JSON_TEXT_STYLE_RULE}

Формат:
{
  "days": [
    { "label": "Пн", "note": "коротко", "meals": ["сніданок – вівсянка на молоці (вівсянка 60 г, молоко 200 мл, банан 1 шт), ~420 ккал", "обід – ..."]${eq.jsonField} }
  ]
}
Кожен прийом у "meals" пиши так: назва страви, у дужках основні інгредієнти З КІЛЬКОСТЯМИ (г, мл або шт), наприкінці орієнтовні ккал. З цього рядка потім складають список покупок, тож без кількостей план марний.
У "note" опиши, що в плані за день (ккал, склад), а не оцінюй його ("добре", "чудово"). Максимум 7 днів. ${PANTRY_RULE[mode]}${eq.rule}`;
}

/** Дефолтний system-промпт (`prefer`) – сумісність зі старими імпортами. */
export const SYSTEM = buildWeekPlanSystem("prefer");

/**
 * Промпт тижневого плану – рівно той, що йде в прод (винесено заради стенду
 * `scripts/eval/pipelines.nutrition.ts`).
 */
export function buildWeekPlanPrompt(input: WeekPlanInput): {
  system: string;
  user: string;
} {
  const { pantry: pantryIn, pantryMode, preferences, targets, locale } = input;
  const prefs = preferences || {};
  const goal = String(prefs.goal || "balanced");
  const loc = String(locale || "uk-UA");
  // Один режим на весь запит – і в секцію комори, і в system-промпт.
  const mode: PantryMode = resolvePantryMode(pantryMode);
  const equipment = resolveEquipment(input.equipment);
  const equipmentSec = equipmentPromptSection(equipment);

  const pantrySec = pantryPromptSection({
    pantry: pantryIn,
    preset: "weekPlan",
    label: "Продукти вдома",
    mode,
  });

  const num = (v: unknown): number | null => {
    const n = Number(v);
    return v != null && Number.isFinite(n) && n > 0 ? n : null;
  };
  const tgt = targets || {};
  const kcal = num(tgt.kcal ?? tgt.dailyTargetKcal);
  const protein = num(tgt.protein_g ?? tgt.dailyTargetProtein_g);
  const fat = num(tgt.fat_g ?? tgt.dailyTargetFat_g);
  const carbs = num(tgt.carbs_g ?? tgt.dailyTargetCarbs_g);
  // Ті самі цілі, що йдуть у day-plan: щоденні, а не на тиждень (D4).
  const targetsStr =
    kcal != null
      ? `\nЦілі НА КОЖЕН ДЕНЬ: ${kcal} ккал, білки ${protein ?? "не задано"} г, жири ${fat ?? "не задано"} г, вуглеводи ${carbs ?? "не задано"} г. Кожен день тримай у межах ±10% цілі.`
      : "";

  const prompt = `Мова: ${loc}. Ціль: ${goal}.${targetsStr}
${pantrySec}
${equipmentSec ? `\n${equipmentSec}\n` : ""}
Запропонуй приблизний план харчування на 7 днів (коротко, реалістично).
Не створюй список покупок: користувач генерує його окремо у «Коморі».`;

  return { system: buildWeekPlanSystem(mode, equipment), user: prompt };
}

/**
 * POST /api/nutrition/week-plan – згенерувати план харчування на тиждень.
 * CORS / token / quota / rate-limit виставляє роутер.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const apiKey = (req as WithAnthropicKey).anthropicKey as string;
  const userId = (req as WithAnthropicKey).user?.id;

  const input = parseBody(WeekPlanSchema, req);
  const prompt = buildWeekPlanPrompt(input);

  const provider = getLLMProvider({
    provider: env.LLM_NUTRITION_PROVIDER,
    anthropicApiKey: apiKey,
    openrouterModel: env.OPENROUTER_NUTRITION_MODEL,
  });
  const result = await invokeLLM(provider, {
    model: env.NUTRITION_MODEL,
    maxTokens: 4000,
    temperature: 0.25,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    timeoutMs: NUTRITION_AI_TIMEOUTS_MS.weekPlan,
    endpoint: "week-plan",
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
  let jsonParsed: unknown = null;
  try {
    jsonParsed = extractJsonFromText(out);
  } catch {
    jsonParsed = null;
  }
  // Не-JSON або план без жодного дня: 502, квота повертається (5xx).
  if (!isParsedJson(jsonParsed)) throw makeAiBadOutputError(res, "week-plan");
  const plan: NormalizedWeekPlan = fitWeekPlanToBytes(
    normalizeWeekPlan(jsonParsed, resolveEquipment(input.equipment)),
  );
  if (plan.days.length === 0) throw makeAiBadOutputError(res, "week-plan");
  res.status(200).json({ plan, rawText: null });
}
