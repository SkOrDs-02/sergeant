/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Видалення запису журналу з «Повернути» і, коли під цей запис щось списано
 * з комори, другим тостом «Повернути в комору» (рішення власника
 * 2026-12-26). Спільне для журналу й аркуша прийому.
 *
 * Комора не поповнюється сама: людина могла справді зʼїсти продукт і
 * прибирати дублікат. Пропозиція стає в чергу за тостом видалення, як і
 * «Списати … із комори?» (`useMealPantryOffer`): одна думка за раз. Запис
 * повернули в журнал, то й пропозиції немає.
 */
import { useCallback, useEffect, useRef } from "react";
import type { Meal } from "@sergeant/nutrition-domain";
import type { ToastContextValue } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { nutritionMealFeedbackMessages as COPY } from "@shared/i18n/uk.nutritionMealFeedback";
import { formatPantryQty } from "../lib/formatPantryQty";
import { mealPantryReceipts } from "../lib/mealPantryReceipts";
import { displayFoodName } from "../lib/pantryTextParser";
import type { PantryConsumeReceipt } from "./usePantryConsumeWrite";

/** Стільки ж, як пропозиція після чека: за секунди її не встигнути прочитати. */
const RETURN_OFFER_MS = 12_000;

export interface MealPantryReturnPort {
  canRevert: (receipt: PantryConsumeReceipt) => boolean;
  revert: (receipt: PantryConsumeReceipt) => boolean;
}

export type RemoveMeal = (date: string, meal: Meal) => void;

export function useRemoveMeal({
  log,
  toast,
  pantry,
}: {
  log: {
    handleRemoveMeal: (date: string, meal: Meal, undoToastId: number) => void;
    handleRestoreMeal: (date: string, meal: Meal) => void;
  };
  toast: ToastContextValue;
  pantry: MealPantryReturnPort;
}): RemoveMeal {
  // Тости живуть довше за рендер: комора читається в мить показу й тапу.
  const latest = useRef({ log, toast, pantry });
  useEffect(() => {
    latest.current = { log, toast, pantry };
  });

  return useCallback((date, meal) => {
    if (!meal?.id) return;
    let restored = false;

    /** Квитанцій буває кілька (запис правили з комори): по одній за раз. */
    const offerNext = (receipts: readonly PantryConsumeReceipt[]) => {
      const [receipt, ...rest] = receipts;
      if (!receipt) return;
      if (!latest.current.pantry.canRevert(receipt)) {
        offerNext(rest);
        return;
      }
      const name = displayFoodName(receipt.before.name);
      const qty = formatPantryQty(receipt.deducted, receipt.unit) ?? "";
      const fill = (text: string) =>
        text.replace("{qty}", qty).replace("{name}", name);
      const offerId = latest.current.toast.info(
        fill(COPY.pantryReturnOffer),
        RETURN_OFFER_MS,
        {
          label: COPY.pantryReturnCta,
          onClick: () => {
            const { pantry: port, toast: t } = latest.current;
            // Друге натискання під час анімації закриття: квитанції вже немає.
            if (!mealPantryReceipts(meal.id).some((r) => r.id === receipt.id)) {
              return;
            }
            if (port.revert(receipt)) t.success(fill(COPY.pantryReturned));
            else t.error(COPY.pantryReturnFailed);
          },
        },
      );
      latest.current.toast.afterGone(offerId, () => offerNext(rest));
    };

    const removedToastId = showUndoToast(latest.current.toast, {
      msg: "Запис видалено",
      onUndo: () => {
        latest.current.log.handleRestoreMeal(date, meal);
        restored = true;
      },
    });
    latest.current.log.handleRemoveMeal(date, meal, removedToastId);
    const receipts = mealPantryReceipts(meal.id);
    if (receipts.length === 0) return;
    latest.current.toast.afterGone(removedToastId, () => {
      if (!restored) offerNext(receipts);
    });
  }, []);
}
