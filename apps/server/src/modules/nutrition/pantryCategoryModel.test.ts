// Контракт із моделлю (фаза Б, §5): вузький JSON, відповідь поза переліком
// відкидається. Чисті функції, без мережі.
import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";
import { describe, expect, it } from "vitest";
import {
  auditModelName,
  PANTRY_CATEGORY_PROMPT_VERSION,
  PANTRY_CATEGORY_SYSTEM,
  parseModelAnswer,
} from "./pantryCategoryModel.js";

describe("parseModelAnswer", () => {
  it("валідна відповідь: id категорії й аудит із впевненістю та причиною", () => {
    const out = parseModelAnswer(
      '{"category":"ready_meals","confidence":0.9,"reason":"Слойка це випічка."}',
      "google/gemini-2.5-flash-lite",
    );
    expect(out).toEqual({
      ok: true,
      categoryId: "ready_meals",
      audit: {
        model: "google/gemini-2.5-flash-lite",
        promptVersion: PANTRY_CATEGORY_PROMPT_VERSION,
        category: "ready_meals",
        confidence: 0.9,
        reason: "Слойка це випічка.",
        raw: '{"category":"ready_meals","confidence":0.9,"reason":"Слойка це випічка."}',
      },
    });
  });

  it("JSON, обгорнутий текстом, витягується", () => {
    const out = parseModelAnswer(
      'Ось відповідь: {"category":"legumes","confidence":1,"reason":"Нут"} готово',
      "m",
    );
    expect(out.ok && out.categoryId).toBe("legumes");
  });

  it("«other» з упевненістю від 0.5 приймається", () => {
    const out = parseModelAnswer(
      '{"category":"other","confidence":0.8,"reason":"Не їжа"}',
      "m",
    );
    expect(out.ok && out.categoryId).toBe("other");
  });

  it.each([
    ["нижче порогу", '{"category":"other","confidence":0.3,"reason":"?"}'],
    ["без числа", '{"category":"other","reason":"?"}'],
    ["число не число", '{"category":"other","confidence":"так"}'],
  ])("«other» %s відкидається як low_confidence_other", (_l, text) => {
    expect(parseModelAnswer(text, "m")).toEqual({
      ok: false,
      failure: "low_confidence_other",
    });
  });

  it("низька впевненість не заважає іншим категоріям", () => {
    const out = parseModelAnswer('{"category":"meat","confidence":0.2}', "m");
    expect(out.ok && out.categoryId).toBe("meat");
  });

  it.each([
    [
      "поза переліком",
      '{"category":"frozen","confidence":1}',
      "out_of_catalog",
    ],
    ["мітка замість id", '{"category":"Консерви"}', "out_of_catalog"],
    ["регістр id", '{"category":"Meat"}', "out_of_catalog"],
    ["не JSON", "не знаю", "bad_output"],
    ["порожньо", "", "bad_output"],
    ["масив", '[{"category":"meat"}]', "bad_output"],
    ["категорія не рядок", '{"category":3}', "bad_output"],
    ["без категорії", '{"confidence":1}', "bad_output"],
  ])("%s відкидається: %s", (_label, text, failure) => {
    expect(parseModelAnswer(text, "m")).toEqual({ ok: false, failure });
  });

  it("впевненість поза [0,1] стискається, сміття стає null", () => {
    const hi = parseModelAnswer('{"category":"meat","confidence":7}', "m");
    const bad = parseModelAnswer('{"category":"meat","confidence":"так"}', "m");
    expect(hi.ok && hi.audit["confidence"]).toBe(1);
    expect(bad.ok && bad.audit["confidence"]).toBeNull();
  });

  it("причина обрізається, сирий текст теж", () => {
    const long = "я".repeat(5000);
    const out = parseModelAnswer(
      JSON.stringify({ category: "meat", reason: long }),
      "m",
    );
    expect(out.ok && String(out.audit["reason"]).length).toBe(200);
    expect(out.ok && String(out.audit["raw"]).length).toBe(600);
  });
});

describe("auditModelName", () => {
  const base = {
    openrouterNutritionModel: "google/gemini-2.5-flash-lite",
    openrouterModel: "global/override",
    nutritionModel: "claude-haiku-4-5",
  };
  it("OpenRouter: модель шляху, далі глобальна, далі NUTRITION_MODEL", () => {
    expect(auditModelName({ provider: "openrouter", ...base })).toBe(
      "google/gemini-2.5-flash-lite",
    );
    expect(
      auditModelName({
        provider: "openrouter",
        ...base,
        openrouterNutritionModel: "",
      }),
    ).toBe("global/override");
    expect(
      auditModelName({
        provider: "openrouter",
        ...base,
        openrouterNutritionModel: "",
        openrouterModel: "",
      }),
    ).toBe("claude-haiku-4-5");
  });
  it("Anthropic: NUTRITION_MODEL, навіть якщо OpenRouter-модель задана", () => {
    expect(auditModelName({ provider: "anthropic", ...base })).toBe(
      "claude-haiku-4-5",
    );
  });
});

describe("системний промпт", () => {
  it("перелічує всі 18 id каталогу з мітками", () => {
    for (const [id, label] of Object.entries(PANTRY_CATEGORY_LABELS)) {
      expect(PANTRY_CATEGORY_SYSTEM).toContain(`- ${id}: ${label}`);
    }
    expect(Object.keys(PANTRY_CATEGORY_LABELS)).toHaveLength(18);
  });

  it("без довгого тире поза цитатою правила про нього", () => {
    const text = PANTRY_CATEGORY_SYSTEM.replaceAll("«—»", "");
    expect(text).not.toContain("—");
  });

  it("не просить нічого про користувача, ціну чи кількість", () => {
    expect(PANTRY_CATEGORY_SYSTEM).not.toMatch(/користувач|кількіст|ціна/iu);
  });
});
