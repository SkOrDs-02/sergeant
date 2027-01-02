/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Запис одного дня: підсумок і чотири прийоми. Органи керування записом
 * (перемикач дати, пошук, копія дня) живуть у `LogCard`, поза цією секцією.
 */
import { formatNumberUk } from "@sergeant/shared";
import {
  getDaySummary,
  type Meal,
  type MealTypeId,
} from "@sergeant/nutrition-domain";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { focusFallbackProps } from "@shared/lib/ui/focusFallback";
import { MEAL_META, MEAL_ORDER } from "../lib/mealTypes";
import { MealRow } from "./MealRow";

const t = nutritionPagesMessages.log;

interface DayLogSheetProps {
  meals: Meal[];
  groups: Partial<Record<MealTypeId, Meal[]>>;
  selectedDate: string;
  onAddMeal?: ((type: MealTypeId) => void) | undefined;
  onOpenMealType: (type: MealTypeId) => void;
  onRemoveMeal?: ((date: string, meal: Meal) => void) | undefined;
  onEditMeal?: ((date: string, meal: Meal) => void) | undefined;
}

function DayTotals({ meals }: { meals: Meal[] }) {
  const day = getDaySummary({ day: { meals } }, "day");
  if (!day.hasAnyMacros) return null;
  // Частка рахується від денної суми. Мінімум 1 %: округлення до нуля
  // сказало б, що здогадок у дні немає.
  const estimatedPct =
    day.estimatedKcalShare > 0
      ? Math.max(1, Math.round(day.estimatedKcalShare * 100))
      : 0;
  const known = (key: "kcal" | "protein_g" | "fat_g" | "carbs_g") =>
    meals.some((m) => m.macros?.[key] != null);
  const macros = (["protein_g", "fat_g", "carbs_g"] as const).filter(known);

  return (
    <div className="rounded-panel bg-nutrition-tint px-4 py-3 text-text">
      {known("kcal") && (
        <p className="tabular-nums">
          <span className="text-style-display">
            {formatNumberUk(Math.round(day.kcal))}
          </span>{" "}
          <span className="text-style-body">{t.kcal}</span>
        </p>
      )}
      {macros.length > 0 && (
        <p className="text-style-label">
          {macros.map((key, i) => (
            <span key={key}>
              {i > 0 && " · "}
              {t[key]} {formatNumberUk(Math.round(day[key]))}
              {"\u00a0"}
              {t.grams}
            </span>
          ))}
        </p>
      )}
      {estimatedPct > 0 && (
        <p className="mt-1 text-style-caption">
          {t.estimated.replace("{n}", String(estimatedPct))}
        </p>
      )}
    </div>
  );
}

/** Час у заголовку прийому, коли він спільний для всіх страв. */
function sharedTime(meals: Meal[]): string {
  const first = meals[0]?.time ?? "";
  return meals.every((m) => m.time === first) ? first : "";
}

export function DayLogSheet({
  meals,
  groups,
  selectedDate,
  onAddMeal,
  onOpenMealType,
  onRemoveMeal,
  onEditMeal,
}: DayLogSheetProps) {
  return (
    <section
      aria-label={`Записи за ${selectedDate}`}
      className="focus-ring flex flex-col gap-4 rounded-lg"
      tabIndex={-1}
      {...focusFallbackProps("nutrition-day-log")}
    >
      <DayTotals meals={meals} />

      <div>
        {MEAL_ORDER.map((type) => {
          const list = groups[type] ?? [];
          const { label } = MEAL_META[type];
          if (list.length === 0) {
            return (
              <div
                key={type}
                className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-3 gap-y-1"
              >
                <h2 className="text-style-title text-text">{label}</h2>
                {onAddMeal && (
                  <Button
                    variant="text"
                    size="sm"
                    onClick={() => onAddMeal(type)}
                    aria-label={`${t.add}: ${label}`}
                    className="-mr-2 shrink-0"
                  >
                    <Icon name="plus" size="sm" aria-hidden />
                    {t.add}
                  </Button>
                )}
              </div>
            );
          }
          const time = sharedTime(list);
          const kcal = list.reduce((sum, m) => sum + (m.macros?.kcal ?? 0), 0);
          return (
            <div key={type} className="border-b border-line">
              <h2>
                <button
                  type="button"
                  onClick={() => onOpenMealType(type)}
                  className="focus-ring flex min-h-[48px] w-full items-center gap-2 rounded-lg text-left"
                >
                  <span className="mr-auto text-style-title text-text">
                    {label}
                  </span>
                  <span className="text-style-label text-muted tabular-nums">
                    {[
                      list.length > 1 && kcal > 0
                        ? `${formatNumberUk(Math.round(kcal))} ${t.kcal}`
                        : "",
                      time,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <Icon
                    name="chevron-right"
                    size="sm"
                    aria-hidden
                    className="shrink-0 text-subtle"
                  />
                </button>
              </h2>
              <div className="divide-y divide-line">
                {list.map((meal) => (
                  <div key={meal.id}>
                    <SwipeToAction
                      onSwipeLeft={
                        onRemoveMeal
                          ? () => onRemoveMeal(selectedDate, meal)
                          : undefined
                      }
                      rightLabel={
                        <span className="inline-flex items-center gap-1.5">
                          <Icon name="trash" size={18} aria-hidden />
                          {messages.nutrition.mealList.remove}
                        </span>
                      }
                      rightActionLabel={messages.nutrition.mealList.remove}
                      rightColor="bg-danger-strong"
                    >
                      <MealRow
                        meal={meal}
                        showTime={!time}
                        onEdit={
                          onEditMeal
                            ? () => onEditMeal(selectedDate, meal)
                            : undefined
                        }
                      />
                    </SwipeToAction>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
