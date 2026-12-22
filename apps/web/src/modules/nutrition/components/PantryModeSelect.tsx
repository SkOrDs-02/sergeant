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
import { FIELD_LABEL } from "@shared/components/ui/Input";
import { Select } from "@shared/components/ui/Select";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";

const copy = messages.nutrition.pantryMode;

interface PantryModeSelectProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  disabled?: boolean | undefined;
  /** Рядок списку: назва ліворуч, вибране праворуч, тап відкриває вибір. */
  row?: boolean;
}

export function PantryModeSelect({
  prefs,
  setPrefs,
  disabled,
  row = false,
}: PantryModeSelectProps) {
  const select = (
    <Select
      id="pantry-mode-select"
      aria-label={row ? undefined : copy.ariaLabel}
      value={prefs.recipePantryMode}
      onChange={(e) =>
        setPrefs((p) => ({
          ...p,
          recipePantryMode: e.target
            .value as NutritionPrefs["recipePantryMode"],
        }))
      }
      disabled={disabled}
      {...(row && {
        variant: "ghost" as const,
        className:
          "h-[52px] pl-24 text-muted hover:bg-transparent [text-align-last:right]",
      })}
    >
      <option value="prefer">{copy.prefer}</option>
      <option value="only">{copy.only}</option>
      <option value="ignore">{copy.ignore}</option>
    </Select>
  );
  if (row) {
    return (
      <div className="relative border-b border-line">
        <label
          htmlFor="pantry-mode-select"
          className="pointer-events-none absolute left-0 top-1/2 z-1 -translate-y-1/2 text-style-body font-semibold text-text"
        >
          {nutritionPagesMessages.menu.pantry}
        </label>
        <div className="-mr-3">{select}</div>
      </div>
    );
  }
  return (
    <div>
      <label htmlFor="pantry-mode-select" className={`${FIELD_LABEL} mb-1`}>
        {copy.label}
      </label>
      {select}
      <span className="block text-style-caption text-muted mt-1">
        {copy.scopeHint}
      </span>
    </div>
  );
}
