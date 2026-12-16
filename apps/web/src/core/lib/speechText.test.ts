import { describe, expect, it } from "vitest";
import { normalizeTextForSpeech, splitSpeechChunks } from "./speechText";

describe("normalizeTextForSpeech", () => {
  it.each([
    ["Вага 72,4 кг.", "Вага 72 цілих 4 десятих кілограма."],
    ["Вага 72.4 кг", "Вага 72 цілих 4 десятих кілограма"],
    ["Схуд на 0,5 кг", "Схуд на нуль цілих 5 десятих кілограма"],
    ["Випив 1,25 л", "Випив одна ціла 25 сотих літра"],
    ["Темп 2,1", "Темп дві цілих одна десята"],
    ["Твоя вага 72,4.", "Твоя вага 72 цілих 4 десятих."],
    ["Індекс 23,5, а ціль 22", "Індекс 23 цілих 5 десятих, а ціль 22"],
    ["Версія 1.2.3", "Версія 1.2.3"],
    ["Ріст 21,5%", "Ріст 21 ціла 5 десятих відсотка"],
  ])("дріб словами: %s", (input, expected) => {
    expect(normalizeTextForSpeech(input)).toBe(expected);
  });

  it.each([
    ["Витратив 1 250 грн", "Витратив 1250 гривень"],
    ["Лишилось 1 грн", "Лишилось одна гривня"],
    ["Ще 2 хв", "Ще дві хвилини"],
    ["Зʼїв 300 г сиру", "Зʼїв 300 грамів сиру"],
    ["Це 2100 ккал", "Це 2100 кілокалорій"],
    ["Пробіг 3 км", "Пробіг 3 кілометри"],
    ["Бюджет 12 500,50 грн", "Бюджет 12500 цілих 50 сотих гривні"],
    ["Виконано 80%", "Виконано 80 відсотків"],
    ["Сон 11 год", "Сон 11 годин"],
  ])("одиниці й тисячі: %s", (input, expected) => {
    expect(normalizeTextForSpeech(input)).toBe(expected);
  });

  it("позначення не плутає з початком слова", () => {
    expect(normalizeTextForSpeech("Купив 5 мішків і 3 груші")).toBe(
      "Купив 5 мішків і 3 груші",
    );
  });

  it("дата читається датою, версія й час лишаються як є", () => {
    expect(normalizeTextForSpeech("Запис від 16.12.2026.")).toBe(
      "Запис від 16 грудня 2026 року.",
    );
    expect(normalizeTextForSpeech("Версія 16.12 вийшла о 10:30")).toBe(
      "Версія 16.12 вийшла о 10:30",
    );
  });

  it("рядки списку стають окремими реченнями без маркерів", () => {
    expect(
      normalizeTextForSpeech(
        "Сьогодні:\n- сніданок 450 ккал\n- обід\n1. вечеря",
      ),
    ).toBe("Сьогодні: сніданок 450 кілокалорій. обід. вечеря");
  });
});

describe("splitSpeechChunks", () => {
  it("коротка відповідь іде одним запитом", () => {
    expect(splitSpeechChunks("Привіт")).toEqual(["Привіт"]);
    expect(splitSpeechChunks("")).toEqual([]);
  });

  it("перша частина коротка, решта до двохсот знаків, текст не губиться", () => {
    const sentence =
      "Сьогодні ти зʼїв дві тисячі кілокалорій і це в межах цілі.";
    const text = Array.from({ length: 10 }, () => sentence).join(" ");

    const chunks = splitSpeechChunks(text);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0]).toBe(sentence);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(400);
    expect(chunks.join(" ")).toBe(text);
  });

  it("короткий хвіст приклеюється до попередньої частини", () => {
    const first = "Перше речення достатньо довге, щоб закрити першу частину.";
    expect(splitSpeechChunks(`${first} Так.`)).toEqual([`${first} Так.`]);
  });

  it("речення без крапок ріже по пробілах, не довше за стелю", () => {
    const text = Array.from({ length: 150 }, () => "слово").join(" ");
    const chunks = splitSpeechChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(400);
    expect(chunks.join(" ")).toBe(text);
  });
});
