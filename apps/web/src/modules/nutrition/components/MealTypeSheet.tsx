/**
 * Last validated: 2026-09-15
 * Status: Active
 *
 * Аркуш ОДНОГО прийому дня — «що в мене у вечері».
 *
 * AI-CONTEXT (рішення власника 2026-09-15). Тап по сегменту hero-стрічки
 * (`MealStrip`) доти відкривав форму додавання з уже обраним типом. Сегмент
 * при цьому НЕСЕ факт («Вечеря, 520 ккал»), тож природне продовження тапу —
 * розгорнути цей факт, а не почати новий запис: число на сегменті вже є
 * підсумком, і єдине, чого про нього не видно, — з чого воно склалось.
 *
 * Додати страву можна до відкритого прийому. Порожні прийоми ведуть
 * просто до форми, а видалення останнього запису закриває аркуш.
 *
 * Рядки ті самі, що й у журналі (`MealRow` + `SwipeToAction`), бо це та сама
 * річ під іншим зрізом: тап по рядку веде в редагування, свайп ліворуч
 * видаляє. Списку тут не більше десятка рядків (один прийом одного дня),
 * тож віртуалізація не потрібна.
 */
import { Icon } from "@shared/components/ui/Icon";
import { Button } from "@shared/components/ui/Button";
import { Measure } from "@shared/components/ui/Measure";
import { Sheet } from "@shared/components/ui/Sheet";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { clampNonNegative, pluralUa } from "@sergeant/shared";
import type { Meal, MealTypeId } from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { MEAL_META } from "../lib/mealTypes";
import { MealRow } from "./MealRow";

interface MealTypeSheetProps {
  /** `null` — аркуш закритий; тип прийому тут же і є ознакою відкриття. */
  mealType: MealTypeId | null;
  /** Записи ЦЬОГО прийому за `date`, у порядку журналу. */
  meals: Meal[];
  /** День, до якого належать записи — потрібен обробникам журналу. */
  date: string;
  onClose: () => void;
  onEditMeal: (date: string, meal: Meal) => void;
  onRemoveMeal: (date: string, meal: Meal) => void;
  /** Лише в журналі: копія прийому на інший день або прийом. */
  onAddMeal?: ((type: MealTypeId) => void) | undefined;
  onCopy?: (() => void) | undefined;
}

export function MealTypeSheet({
  mealType,
  meals,
  date,
  onClose,
  onEditMeal,
  onRemoveMeal,
  onAddMeal,
  onCopy,
}: MealTypeSheetProps) {
  if (!mealType) return null;

  const copy = messages.nutrition.mealTypeSheet;
  const meta = MEAL_META[mealType];
  const kcal = meals.reduce(
    (sum, m) => sum + clampNonNegative(m?.macros?.kcal),
    0,
  );

  return (
    <Sheet
      open
      trayAbovePanel
      onClose={onClose}
      title={meta.label}
      description={
        <span className="inline-flex items-center gap-1 tabular-nums">
          {meals.length}{" "}
          {pluralUa(meals.length, {
            one: copy.entriesOne,
            few: copy.entriesFew,
            many: copy.entriesMany,
          })}
          <span aria-hidden>·</span>
          <Measure value={Math.round(kcal)} unit={copy.kcalUnit} />
        </span>
      }
      footer={
        (onCopy || onAddMeal) && (
          <div className="grid gap-2">
            {onAddMeal && (
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  onClose();
                  onAddMeal(mealType);
                }}
              >
                <Icon name="plus" size="sm" aria-hidden />
                {copy.addDish}
              </Button>
            )}
            {onCopy && (
              <Button variant="ghost" className="w-full" onClick={onCopy}>
                {nutritionPagesMessages.log.copyMeal}
              </Button>
            )}
          </div>
        )
      }
    >
      <ul className="divide-y divide-line">
        {meals.map((meal) => (
          <li key={meal.id}>
            <SwipeToAction
              onSwipeLeft={() => onRemoveMeal(date, meal)}
              rightLabel={<span>{copy.remove}</span>}
              rightActionLabel={copy.remove}
              rightColor="bg-danger-strong"
            >
              <MealRow
                meal={meal}
                onEdit={() => onEditMeal(date, meal)}
                onRemove={() => onRemoveMeal(date, meal)}
              />
            </SwipeToAction>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
