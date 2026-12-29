/**
 * Last validated: 2026-08-10
 * Status: Active
 *
 * Пікер «Як враховувати комору». Один контрол на весь розділ «Меню» —
 * значення живе в `prefs.recipePantryMode` і керує ТРЬОМА генераторами:
 * рецептами, денним планом і тижневим планом.
 *
 * AI-CONTEXT: раніше цей select стояв тільки в картці рецептів, і вибір
 * «Не враховувати комору» на плани не впливав узагалі — параметр не
 * доїжджав ні в тіло запиту, ні в промпт. Контрол винесено сюди, щоб він
 * був на обох під-вкладках і щоб копія («усіх генераторів») не розʼїхалась
 * між двома копіпастами.
 */
import type { Dispatch, SetStateAction } from "react";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { SelectRow } from "./SelectRow";

const copy = messages.nutrition.pantryMode;

interface PantryModeSelectProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  disabled?: boolean | undefined;
}

export function PantryModeSelect({
  prefs,
  setPrefs,
  disabled,
}: PantryModeSelectProps) {
  return (
    <SelectRow
      id="pantry-mode-select"
      variant="default"
      label={nutritionPagesMessages.menu.pantry}
      value={prefs.recipePantryMode}
      options={[
        { value: "prefer", label: copy.prefer },
        { value: "only", label: copy.only },
        { value: "ignore", label: copy.ignore },
      ]}
      onChange={(recipePantryMode) =>
        setPrefs((p) => ({ ...p, recipePantryMode }))
      }
      disabled={disabled}
    />
  );
}
