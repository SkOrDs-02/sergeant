import type {
  NutritionNotFoodHint,
  NutritionNotFoodKind,
  NutritionPhotoResult,
} from "@sergeant/api-client";
import { mealTypeByNow } from "@sergeant/nutrition-domain";

import type { MealFormState } from "../components/meal-sheet/mealFormUtils";
import { currentTime } from "../components/meal-sheet/mealFormUtils";

const NOT_FOOD_COPY: Record<
  NutritionNotFoodKind,
  { lead: string; action: string }
> = {
  animal: {
    lead: "Це не страва, а тваринка",
    action:
      "Краще погладь і пригости смаколиком, а для журналу зроби фото їжі.",
  },
  person: {
    lead: "Це людина, а не страва",
    action: "Наведи камеру на тарілку або введи КБЖВ вручну.",
  },
  other: {
    lead: "Не бачу тут страви",
    action: "Спробуй інше фото або введи КБЖВ вручну.",
  },
};

/** Чек і меню: окрема репліка поверх `notFoodKind: "other"` (D5). */
const NOT_FOOD_HINT_COPY: Record<
  NutritionNotFoodHint,
  { lead: string; action: string }
> = {
  receipt: {
    lead: "Це схоже на чек, а не на їжу",
    action: "Чеки розбирає Фінік. Для журналу зроби фото страви.",
  },
  menu: {
    lead: "Це схоже на меню, а не на їжу",
    action: "Для журналу сфотографуй страву, яку ти їси.",
  },
};

/**
 * Текст відмови, коли сервер повернув `isFood: false`.
 *
 * Копія повідомлення веб-картки (`PhotoAnalyzeCard` → `NotFoodNotice`) — обидві
 * поверхні мають казати людині те саме, бо причина відмови серверна й спільна.
 * Тут це один рядок у полі `err`, а не блок, тож заголовок і дія склеєні.
 */
export function notFoodMessage(
  dishName?: string | null,
  kind?: NutritionNotFoodKind | null,
  hint?: NutritionNotFoodHint | null,
): string {
  const what = (dishName || "").trim();
  // Запасний варіант на майбутнє: невідоме значення від новішого сервера не
  // має ронятись на `undefined.lead`.
  const copy =
    (hint ? NOT_FOOD_HINT_COPY[hint] : undefined) ??
    NOT_FOOD_COPY[kind ?? "other"] ??
    NOT_FOOD_COPY.other;
  return hint && NOT_FOOD_HINT_COPY[hint]
    ? `${copy.lead}. ${copy.action}`
    : what
      ? `${copy.lead}: на фото схоже на «${what}». ${copy.action}`
      : `${copy.lead}. ${copy.action}`;
}

/** Мапінг відповіді analyze-photo → поля кроку «fill» AddMealSheet. */
export function mapPhotoResultToMealForm(
  result: NutritionPhotoResult,
): Pick<
  MealFormState,
  | "name"
  | "mealType"
  | "kcal"
  | "protein_g"
  | "fat_g"
  | "carbs_g"
  | "err"
  | "time"
> {
  const m = result.macros;
  const kcal =
    m.kcal != null && Number.isFinite(m.kcal) ? Math.round(m.kcal) : null;
  const p =
    m.protein_g != null && Number.isFinite(m.protein_g)
      ? Math.round(m.protein_g)
      : null;
  const f =
    m.fat_g != null && Number.isFinite(m.fat_g) ? Math.round(m.fat_g) : null;
  const c =
    m.carbs_g != null && Number.isFinite(m.carbs_g)
      ? Math.round(m.carbs_g)
      : null;

  const lowConf = (result.confidence ?? 0) < 0.4;
  const hasQuestions =
    Array.isArray(result.questions) && result.questions.length > 0;
  const err =
    lowConf || hasQuestions
      ? "AI оцінив приблизно. Перевір назву та КБЖВ (можливі уточнення в веб-версії: refine)."
      : "";

  return {
    name: (result.dishName || "").trim() || "Страва з фото",
    mealType: mealTypeByNow(),
    time: currentTime(),
    kcal: kcal != null ? String(kcal) : "",
    protein_g: p != null ? String(p) : "",
    fat_g: f != null ? String(f) : "",
    carbs_g: c != null ? String(c) : "",
    err,
  };
}
