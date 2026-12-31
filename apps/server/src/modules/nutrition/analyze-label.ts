/**
 * POST /api/nutrition/analyze-label: прочитати таблицю харчової цінності з
 * фото етикетки (спека `nutrition-shared-products.md`, Р6).
 *
 * Фото ніде не зберігається: кадр іде моделі й відкидається. Модель
 * повертає лише значення на 100 г і, якщо видно, назву й марку. Людина
 * перевіряє поля перед збереженням, тож тут нічого не пишеться в базу.
 *
 * Квота (`week:label`, Free 10 на тиждень) і vision-транспорт стоять у
 * роутері. Згоди на дані здоровʼя немає навмисно (Р11).
 */
import type { Request, Response } from "express";
import {
  AnalyzeLabelResponseSchema,
  AnalyzePhotoSchema,
  type NutritionLabel,
} from "@sergeant/shared/schemas";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { parseBody } from "../../http/validate.js";
import { makeAiProviderError } from "../../obs/errors.js";
import { JSON_TEXT_STYLE_RULE } from "../../lib/prompt-builders.js";
import { als } from "../../obs/requestContext.js";
import { visionModel, visionViaOpenRouter } from "./visionTransport.js";
import {
  anthropicMessages,
  extractAnthropicText,
} from "../../lib/anthropic.js";
import { validateImageBase64 } from "../../lib/imageMagic.js";
import { nutritionPhotoRejectedTotal } from "../../obs/metrics.js";
import {
  isNonEmptyObject,
  makeAiBadOutputError,
  sendPhotoRejection,
} from "./aiOutput.js";
import { abortOnClientClose } from "../../http/clientAbort.js";
import { checkContributionQuality } from "./productContributions.js";

type AnthropicErrorPayload = { error?: { message?: string } };
type WithAnthropicKey = Request & {
  anthropicKey?: string;
  user?: { id: string };
};

export const LABEL_SYSTEM = `Ти читаєш етикетки харчових продуктів.
Поверни ТІЛЬКИ валідний JSON без markdown і без додаткового тексту.
${JSON_TEXT_STYLE_RULE}

Завдання: знайти на фото таблицю харчової (поживної) цінності і переписати
значення НА 100 г (або 100 мл), рівно як надруковано. Нічого не вигадуй і
не оцінюй: число, якого на фото не видно або не прочитати, це null.

Правила:
- Калорійність бери в ккал. Часто надруковано обидва числа, наприклад
  "485 кДж (116 ккал)": бери число біля "ккал"/"kcal", не біля "кДж"/"kJ".
  Якщо надруковано лише кДж, поділи на 4,184.
- Якщо таблиця дає значення лише на порцію і вказана вага порції в г чи мл,
  перерахуй на 100 г. Якщо ваги порції немає, постав null.
- Кома в числах це десятковий роздільник: "2,5" = 2.5.
- "name" і "brand" заповнюй, лише якщо вони чітко видно на фото, інакше null.
- Якщо в кадрі немає таблиці харчової цінності, поверни "isLabel": false і
  "label": null.

Формат:
{
  "isLabel": boolean,
  "label": {
    "name": string|null, "brand": string|null,
    "kcal_100g": number|null, "protein_100g": number|null,
    "fat_100g": number|null, "carbs_100g": number|null,
    "fiber_100g": number|null, "sugars_100g": number|null,
    "saturatedFat_100g": number|null, "salt_100g": number|null
  }|null
}`;

const NUMBER_FIELDS = [
  ["kcal_100g", 1000],
  ["protein_100g", 100],
  ["fat_100g", 100],
  ["carbs_100g", 100],
  ["fiber_100g", 100],
  ["sugars_100g", 100],
  ["saturatedFat_100g", 100],
  ["salt_100g", 100],
] as const;

function toNumber(v: unknown, max: number): number | null {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== ""
        ? Number(v.replace(",", "."))
        : NaN;
  if (!Number.isFinite(n) || n < 0 || n > max) return null;
  // Дві цифри після коми: сіль і насичені жири друкують як «0,06 г», і
  // округлення до десятих зробило б із них 0,1.
  return Math.round(n * 100) / 100;
}

function toText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, 200);
  return t || null;
}

/**
 * Зводить сирий вивід моделі до контракту. Поле поза межами чи не число
 * стає `null`, а не валить відповідь: людина однаково перевіряє все сама.
 */
export function normalizeLabelResult(raw: Record<string, unknown>): {
  isLabel: boolean;
  label: NutritionLabel | null;
} {
  const src = raw["label"];
  if (raw["isLabel"] !== true || !src || typeof src !== "object") {
    return { isLabel: false, label: null };
  }
  const l = src as Record<string, unknown>;
  const label = {
    name: toText(l["name"]),
    brand: toText(l["brand"]),
  } as NutritionLabel;
  for (const [key, max] of NUMBER_FIELDS) {
    label[key] = toNumber(l[key], max);
  }
  // кДж понад 1000 (усе, що калорійніше за ~239 ккал) межа поля вже
  // обнулила б; читаємо сире число з межею кДж і перераховуємо нижче.
  if (label.kcal_100g == null) {
    const raw = toNumber(l["kcal_100g"], 1000 * 4.184);
    if (raw != null) label.kcal_100g = raw;
  }
  // Модель інколи переписує кДж у поле ккал («485 кДж (116 ккал)» → 485).
  // Якщо число не сходиться з макросами за Атвотером, а його перерахунок
  // із кДж сходиться, беремо перерахунок: та сама перевірка, що й для
  // внеску в спільну базу, інакше людина отримала б 422 на чужій помилці.
  if (label.kcal_100g != null) {
    const macros = { ...label, name: label.name ?? "" };
    const fromKj = Math.round(label.kcal_100g / 4.184);
    if (
      !checkContributionQuality(macros).ok &&
      checkContributionQuality({ ...macros, kcal_100g: fromKj }).ok
    ) {
      label.kcal_100g = fromKj;
    }
    if (label.kcal_100g > 1000) label.kcal_100g = null;
  }
  const anyMacro =
    label.kcal_100g != null ||
    label.protein_100g != null ||
    label.fat_100g != null ||
    label.carbs_100g != null;
  return anyMacro ? { isLabel: true, label } : { isLabel: false, label: null };
}

export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const apiKey = (req as WithAnthropicKey).anthropicKey as string;
  const userId = (req as WithAnthropicKey).user?.id;

  const { image_base64, mime_type } = parseBody(AnalyzePhotoSchema, req);
  const b64 = image_base64.trim();

  const validation = validateImageBase64(b64, mime_type);
  if (!validation.ok) {
    nutritionPhotoRejectedTotal.inc({
      endpoint: "analyze-label",
      reason: validation.code,
    });
    sendPhotoRejection(req, res, validation);
    return;
  }

  const payload = {
    model: visionModel(),
    max_tokens: 600,
    temperature: 0,
    system: LABEL_SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: validation.mimeType,
              data: b64,
            },
          },
          {
            type: "text",
            text: "Прочитай таблицю харчової цінності на 100 г.",
          },
        ],
      },
    ],
  };

  const { response, data } = await anthropicMessages(apiKey, payload, {
    timeoutMs: 20000,
    endpoint: "analyze-label",
    signal: abortOnClientClose(res),
    allowOpenRouter: visionViaOpenRouter(),
    traceId: als.getStore()?.traceId ?? undefined,
    ...(userId ? { userId } : {}),
  });
  if (!response || !response.ok) {
    throw makeAiProviderError({
      rawProviderMessage: (data as AnthropicErrorPayload)?.error?.message,
      status: response?.status,
    });
  }

  const parsed = extractJsonFromText(extractAnthropicText(data));
  if (!isNonEmptyObject(parsed))
    throw makeAiBadOutputError(res, "analyze-label");
  const result = normalizeLabelResult(parsed as Record<string, unknown>);

  // Не етикетка: людина нічого не отримала, квоту повертаємо так само, як
  // фото страв повертає «не їжу».
  if (!result.isLabel) {
    res.locals ??= {};
    res.locals["aiNotFoodRefund"] = true;
  }

  res.status(200).json(AnalyzeLabelResponseSchema.parse(result));
}
