import { describe, expect, it } from "vitest";
import {
  CALQUE,
  CHATBOT_RESIDUE,
  countMatches,
  FALSE_RANGE,
  NEGATIVE_PARALLELISM,
  SIGNPOST,
} from "./copySlop";

describe("copySlop: друга хвиля шаблонів (ресьорч 2026-12-22)", () => {
  it.each([
    ["SIGNPOST", SIGNPOST, "І ось що важливо: записів мало."],
    ["SIGNPOST", SIGNPOST, "А тепер найцікавіше."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Майбутнє вже тут."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Кожен крок наближає до мети."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Сподіваюся, це допоможе."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Нижче наведено список витрат."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Ось кілька порад."],
    ["CHATBOT_RESIDUE", CHATBOT_RESIDUE, "Буду радий допомогти."],
    ["FALSE_RANGE", FALSE_RANGE, "Від кави до оренди, від звичок до сну."],
    [
      "FALSE_RANGE",
      FALSE_RANGE,
      "Від грудки сиру до оренди, від звичок до сну.",
    ],
    ["CALQUE", CALQUE, "Це робить сенс на щоденній основі."],
    [
      "NEGATIVE_PARALLELISM",
      NEGATIVE_PARALLELISM,
      "Не тому, що це модно. А тому, що це рахується.",
    ],
  ] as const)("%s ловить «%s»", (_name, re, text) => {
    expect(countMatches(text, re)).toBeGreaterThan(0);
  });

  it.each([
    ["числовий діапазон", "Витрати від 10 до 15 ₴, від понеділка нові."],
    ["діапазон часу", "Від понеділка до п’ятниці, від ранку до вечора."],
    ["діапазон пір року", "Від весни до осені, від ранку до вечора."],
    ["один діапазон", "Рівні від «поки що збіг» до «тримається стабільно»."],
    ["буквальний час", "Нагадати в кінці дня."],
    ["причина без протиставлення", "Не тому, що ті погані."],
    ["вказівка на місце", "Ось тут видно залишок."],
  ])("не чіпає: %s", (_label, text) => {
    for (const re of [
      SIGNPOST,
      CHATBOT_RESIDUE,
      FALSE_RANGE,
      CALQUE,
      NEGATIVE_PARALLELISM,
    ])
      expect(countMatches(text, re)).toBe(0);
  });
});
