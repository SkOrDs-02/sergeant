/**
 * Status: Active
 *
 * Прийоми дня рядками під hero, у порядку `MEAL_ORDER` (рішення власника
 * 2026-12-22, замінює чотири сегменти в самому hero).
 *
 * Рядок одна кнопка, а наслідок різний (рішення 2026-09-15 чинне): записаний
 * прийом розгортається аркушем `MealTypeSheet`, порожній веде у форму з уже
 * обраним типом. Тому «Додати» видно лише в порожніх.
 */
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import type { MealTypeId } from "@sergeant/nutrition-domain";
import { formatNumberUk } from "@sergeant/shared";

export interface MealRowsSegment {
  type: MealTypeId;
  label: string;
  kcal: number;
  /**
   * Скільки записів у прийомі. Саме воно, а не `kcal`, вирішує, порожній
   * рядок чи ні: запис без КБЖВ дає нуль калорій, але існує.
   */
  count: number;
  /** Час першого запису, `HH:MM`. */
  time?: string | undefined;
}

export interface MealRowsProps {
  segments: readonly MealRowsSegment[];
  onPickMeal: (type: MealTypeId) => void;
}

const ADD_TO_MEAL: Record<MealTypeId, string> = {
  breakfast: "Сніданок не записаний. Додати в сніданок",
  lunch: "Обід не записаний. Додати в обід",
  dinner: "Вечеря не записана. Додати у вечерю",
  snack: "Перекус не записаний. Додати в перекус",
};

const SHOW_MEAL: Record<MealTypeId, string> = {
  breakfast: "Показати записи сніданку",
  lunch: "Показати записи обіду",
  dinner: "Показати записи вечері",
  snack: "Показати записи перекусу",
};

export function MealRows({ segments, onPickMeal }: MealRowsProps) {
  const copy = messages.nutrition.mealRows;
  return (
    <ul
      data-testid="meal-rows"
      aria-label={copy.ariaLabel}
      className="divide-y divide-line"
    >
      {segments.map((seg) => {
        const empty = seg.count <= 0;
        const kcal = `${formatNumberUk(Math.round(seg.kcal))} ${copy.kcalUnit}`;
        return (
          <li key={seg.type}>
            <button
              type="button"
              onClick={() => onPickMeal(seg.type)}
              aria-label={
                empty
                  ? ADD_TO_MEAL[seg.type]
                  : `${[seg.label, seg.time, kcal].filter(Boolean).join(", ")}. ${SHOW_MEAL[seg.type]}`
              }
              className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg py-1 text-left text-text focus-ring"
            >
              <span className="flex-auto">
                <span className="block text-style-body font-semibold">
                  {seg.label}
                </span>
                {!empty && seg.time && (
                  <span className="block text-style-label tabular-nums text-muted">
                    {seg.time}
                  </span>
                )}
              </span>
              {empty ? (
                <span className="flex shrink-0 items-center gap-1.5 text-style-label font-semibold">
                  <Icon name="plus" size="sm" aria-hidden />
                  {copy.add}
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-2 text-style-body tabular-nums">
                  {kcal}
                  <Icon
                    name="chevron-right"
                    size="sm"
                    className="text-muted"
                    aria-hidden
                  />
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
