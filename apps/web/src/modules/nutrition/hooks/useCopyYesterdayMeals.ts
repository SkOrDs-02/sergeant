/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * «Як учора»: копія вчорашніх записів одного прийому в активний день з
 * тостом «Скасувати». У Журналі відлік ведемо від вибраної дати.
 */
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { useCallback } from "react";
import {
  todayISODate,
  addDaysISODate,
  type Meal,
  type MealTypeId,
  type NutritionLog,
} from "@sergeant/nutrition-domain";
import type { ToastApi } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { mealsByTypeForDay } from "../lib/nutritionStats";
import type { MealPantryLink, MealPantryOffer } from "./useMealPantryOffer";

interface CopyYesterdayLog {
  nutritionLog: NutritionLog;
  getActiveDate: () => string;
  handleCopyMeals: (
    meals: readonly Meal[],
    toDate: string,
    mealType?: MealTypeId,
  ) => string[];
  handleRemoveMeal: (date: string, id: string) => void;
}

/** Учорашні (від активного дня) записи цього прийому. */
export function yesterdayMealsOf(
  log: Pick<CopyYesterdayLog, "nutritionLog" | "getActiveDate">,
  mealType: MealTypeId,
): Meal[] {
  return mealsByTypeForDay(
    log.nutritionLog,
    addDaysISODate(log.getActiveDate(), -1),
  )[mealType];
}

export function useCopyYesterdayMeals({
  log,
  toast,
  pantryOffer,
}: {
  log: CopyYesterdayLog;
  toast: ToastApi;
  /** «Списати … із комори?» (OD-27 Х-4 а); лише копія одного рядка. */
  pantryOffer?: MealPantryOffer | undefined;
}): (meals: readonly Meal[], mealType: MealTypeId) => void {
  return useCallback(
    (meals: readonly Meal[], mealType: MealTypeId) => {
      const activeDate = log.getActiveDate();
      const ids = log.handleCopyMeals(meals, activeDate, mealType);
      const pending: { link?: MealPantryLink | undefined } = {};
      const recordToastId = showUndoToast(toast, {
        msg:
          activeDate === todayISODate()
            ? "Скопійовано з учора"
            : "Скопійовано за " +
              formatDayKeyUk(addDaysISODate(activeDate, -1), {
                relative: false,
              }),
        onUndo: () => {
          ids.forEach((id) => log.handleRemoveMeal(activeDate, id));
          pending.link?.undo();
        },
      });
      // Копія кількох рядків пропозиції не дає, як фото з кількома
      // позиціями (П-7 Б): відкрите питання в спеці.
      const [only] = meals;
      pending.link = pantryOffer?.(
        only && ids.length === 1 ? [{ ...only, id: ids[0] ?? only.id }] : [],
        { after: recordToastId },
      );
    },
    [log, toast, pantryOffer],
  );
}
