/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Пропозиція решти макро (рішення власника 2026-11-29): людина вписала
 * лише один-два макро цілі, застосунок пропонує решту, а не виводить із
 * неповного набору калорії («Білки 100» не означає ціль 400 ккал).
 *
 * AI-CONTEXT: це ПРОПОЗИЦІЯ, а не запис. Функція чиста і нічого не знає
 * про те, звідки калорії: викликач передає або число, яке людина вписала
 * сама, або норму за біометрією («Моя норма» / адаптивна). Вага тут лише
 * аргумент, окремого поля ваги в Їжі немає (ADR-0080).
 */
import { ATWATER_KCAL_PER_G, kcalFromMacros } from "./dailyPlanValidation.js";

/** Крок округлення пропонованих грамів. */
export const MACRO_SUGGEST_ROUND_G = 5;
/** Частка калорій цілі, яку пропонуємо жирам, коли порожні жири й вуглеводи. */
export const MACRO_SUGGEST_FAT_KCAL_SHARE = 0.3;
/** Нижня межа жирів, г на кг ваги (діє, коли вага відома). */
export const MACRO_SUGGEST_FAT_MIN_G_PER_KG = 0.6;
/** Білок, г на кг ваги, коли білок порожній і вага відома. */
export const MACRO_SUGGEST_PROTEIN_G_PER_KG = 1.6;
/** Частка калорій для білка, коли білок порожній, а вага невідома. */
export const MACRO_SUGGEST_PROTEIN_KCAL_SHARE_NO_WEIGHT = 0.2;

export type SuggestedMacroKey = "protein_g" | "fat_g" | "carbs_g";

const MACRO_KEYS: readonly SuggestedMacroKey[] = [
  "protein_g",
  "fat_g",
  "carbs_g",
];

const KCAL_PER_G: Record<SuggestedMacroKey, number> = {
  protein_g: ATWATER_KCAL_PER_G.protein,
  fat_g: ATWATER_KCAL_PER_G.fat,
  carbs_g: ATWATER_KCAL_PER_G.carbs,
};

export interface MacroSuggestionInput {
  /** Калорії цілі: вписані людиною або норма за біометрією. */
  kcal: number | null | undefined;
  protein_g: number | null | undefined;
  fat_g: number | null | undefined;
  carbs_g: number | null | undefined;
  /** Вага тіла, кг; `null`, якщо невідома. */
  weightKg?: number | null | undefined;
}

export type MacroSuggestion =
  /** Нічого пропонувати: калорій немає, макро задано всі або остачі немає. */
  | { status: "none" }
  /** Введені макро вже дають більше калорій, ніж ціль. */
  | { status: "exceeds"; kcal: number; macroKcal: number }
  /** `macros` містить лише ті поля, що були порожні. */
  | {
      status: "ready";
      kcal: number;
      macros: Partial<Record<SuggestedMacroKey, number>>;
    };

function positive(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function roundToStep(g: number): number {
  return Math.round(g / MACRO_SUGGEST_ROUND_G) * MACRO_SUGGEST_ROUND_G;
}

function floorToStep(g: number): number {
  return Math.floor(g / MACRO_SUGGEST_ROUND_G) * MACRO_SUGGEST_ROUND_G;
}

/**
 * Пропонує значення для порожніх макро. «Порожнє» = немає або ≤ 0.
 *
 * - порожнє одне поле: отримує всю остачу калорій;
 * - порожній білок (і ще щось): 1,6 г/кг, без ваги 20 % калорій;
 * - порожні жири й вуглеводи: жири 30 % калорій цілі, не менше 0,6 г/кг
 *   (якщо вага відома), решта вуглеводи;
 * - усе округлено до 5 г, не від'ємне; поля, що не остача, не перевищують
 *   калорій, що лишились.
 */
export function suggestRemainingMacros(
  input: MacroSuggestionInput,
): MacroSuggestion {
  const kcalTarget = positive(input.kcal);
  const entered: Record<SuggestedMacroKey, number | null> = {
    protein_g: positive(input.protein_g),
    fat_g: positive(input.fat_g),
    carbs_g: positive(input.carbs_g),
  };
  const missing = MACRO_KEYS.filter((k) => entered[k] == null);
  if (kcalTarget == null || missing.length === 0) return { status: "none" };

  const kcal = Math.round(kcalTarget);
  const enteredKcal = kcalFromMacros({
    protein_g: entered.protein_g,
    fat_g: entered.fat_g,
    carbs_g: entered.carbs_g,
  });
  if (enteredKcal > kcalTarget) {
    return { status: "exceeds", kcal, macroKcal: Math.round(enteredKcal) };
  }

  const weightKg = positive(input.weightKg);
  const out: Partial<Record<SuggestedMacroKey, number>> = {};
  let remaining = kcalTarget - enteredKcal;

  const take = (key: SuggestedMacroKey, wantG: number) => {
    const cap = floorToStep(remaining / KCAL_PER_G[key]);
    const g = Math.max(0, Math.min(roundToStep(wantG), cap));
    out[key] = g;
    remaining -= g * KCAL_PER_G[key];
  };
  const takeRemainder = (key: SuggestedMacroKey) => {
    // Вниз, а не до найближчого: остача не має виводити суму понад ціль.
    const g = Math.max(0, floorToStep(remaining / KCAL_PER_G[key]));
    out[key] = g;
    remaining = Math.max(0, remaining - g * KCAL_PER_G[key]);
  };

  const [only] = missing;
  if (missing.length === 1 && only) {
    takeRemainder(only);
  } else {
    if (entered.protein_g == null) {
      take(
        "protein_g",
        weightKg != null
          ? weightKg * MACRO_SUGGEST_PROTEIN_G_PER_KG
          : (kcalTarget * MACRO_SUGGEST_PROTEIN_KCAL_SHARE_NO_WEIGHT) /
              ATWATER_KCAL_PER_G.protein,
      );
    }
    if (entered.fat_g == null && entered.carbs_g == null) {
      take(
        "fat_g",
        Math.max(
          (kcalTarget * MACRO_SUGGEST_FAT_KCAL_SHARE) / ATWATER_KCAL_PER_G.fat,
          weightKg != null ? weightKg * MACRO_SUGGEST_FAT_MIN_G_PER_KG : 0,
        ),
      );
      takeRemainder("carbs_g");
    } else if (entered.fat_g == null) {
      takeRemainder("fat_g");
    } else if (entered.carbs_g == null) {
      takeRemainder("carbs_g");
    }
  }

  // «Жири 0 г» - не пропозиція: нуль далі читається як порожнє поле.
  for (const k of MACRO_KEYS) {
    if (out[k] !== undefined && !((out[k] ?? 0) > 0)) delete out[k];
  }
  if (!MACRO_KEYS.some((k) => (out[k] ?? 0) > 0)) return { status: "none" };
  return { status: "ready", kcal, macros: out };
}
