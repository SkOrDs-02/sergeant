import { LLM_BOUNDS, clipText } from "./nutritionResponse.js";

// Латинські літери-двійники кириличних (однакове накреслення).
const LATIN_TO_CYRILLIC: Readonly<Record<string, string>> = {
  a: "а",
  e: "е",
  o: "о",
  p: "р",
  c: "с",
  x: "х",
  y: "у",
  i: "і",
  k: "к",
  A: "А",
  B: "В",
  C: "С",
  E: "Е",
  H: "Н",
  I: "І",
  K: "К",
  M: "М",
  O: "О",
  P: "Р",
  T: "Т",
  X: "Х",
  Y: "У",
};

/**
 * Сміття моделі в текстах планів: латинські літери-двійники всередині слова,
 * де вже є кирилиця («кokal» -> «кокал»). Слова повністю латиницею (бренди,
 * «Coca-Cola») і слова без латини не чіпаємо; російські написання не
 * виправляємо (це зона промпта).
 */
export function fixMixedScript(text: string): string {
  return text.replace(/\p{L}+/gu, (word) => {
    if (!/\p{Script=Cyrillic}/u.test(word) || !/\p{Script=Latin}/u.test(word))
      return word;
    return word.replace(/[A-Za-z]/g, (ch) => LATIN_TO_CYRILLIC[ch] ?? ch);
  });
}

/** `clipText` для текстів планів: ще й виправляє змішану абетку в словах. */
export function clipPlanText(
  x: unknown,
  max: number = LLM_BOUNDS.shortText,
): string {
  return fixMixedScript(clipText(x, max));
}
