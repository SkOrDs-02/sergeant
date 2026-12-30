/**
 * AddMealSheetTitle — заголовок аркуша додавання прийому: підпис кроку
 * плюс стрілка «назад», коли з поточного кроку є куди повертатись.
 *
 * Status: Active
 * Last validated: 2026-08-24
 */
import type { MealTypeId } from "@sergeant/nutrition-domain";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { MEAL_META } from "../../lib/mealTypes";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";

const STEP_TITLES: Record<string, string> = {
  source: "Додати прийом їжі",
  photo: "Фото страви",
  package: "На 100 г",
};

const FALLBACK_TITLE = "Додати прийом їжі";

interface AddMealSheetTitleProps {
  step: string;
  editing?: boolean;
  /** Стрілка «назад» показується лише там, де backtrack справді можливий. */
  onBacktrack: () => void;
}

export function mealSheetHeading({
  mealType,
  recordDate,
  ...title
}: AddMealSheetTitleProps & {
  mealType: MealTypeId | null | undefined;
  recordDate: string | undefined;
}) {
  const label =
    title.step === "source" &&
    !title.editing &&
    mealType &&
    MEAL_META[mealType].label;
  const date = recordDate && formatDayKeyUk(recordDate);
  return {
    title: <AddMealSheetTitle {...title} />,
    description: [label, date].filter(Boolean).join(" · ") || undefined,
  };
}

export function AddMealSheetTitle({
  step,
  editing = false,
  onBacktrack,
}: AddMealSheetTitleProps) {
  const canBacktrack = step !== "source" && !editing;
  return (
    <div className="flex items-center gap-2 min-w-0">
      {canBacktrack && (
        <button
          type="button"
          onClick={onBacktrack}
          className="w-9 h-9 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-text hover:bg-line/40 focus-ring"
          aria-label="Назад до вибору способу"
        >
          <Icon name="chevron-left" size="lg" />
        </button>
      )}
      <span className="whitespace-normal [overflow-wrap:anywhere]">
        {editing
          ? messages.nutrition.addMeal.editTitle
          : (STEP_TITLES[step] ?? FALLBACK_TITLE)}
      </span>
    </div>
  );
}
