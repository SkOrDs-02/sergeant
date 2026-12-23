/**
 * Last validated: 2026-07-20
 * Status: Active
 *
 * Description field + merchant hint chips for ManualExpenseSheet.
 * Extracted for Hard Rule #18 (`max-lines: 600`).
 */
import type { Dispatch, SetStateAction } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";
import type { FrequentMerchant } from "@sergeant/finyk-domain/domain/personalization";
import { Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { formatMoney, pluralTimes } from "@sergeant/shared";
import { CATEGORY_SLUGS, upgradeCategory } from "./manualExpenseCategories";
import type { ExpenseFormValues } from "./manualExpenseForm";

interface ManualExpenseDescriptionSectionProps {
  formId: string;
  descId: string;
  isSubmitting: boolean;
  showMerchantHints: boolean;
  merchantSuggestions: FrequentMerchant[];
  setDescFocused: Dispatch<SetStateAction<boolean>>;
  /** Widened to `string` — the sheet also uses this setter for income-slug picks. */
  setAiAppliedCategory: Dispatch<SetStateAction<string | null>>;
  register: UseFormRegister<ExpenseFormValues>;
  setValue: UseFormSetValue<ExpenseFormValues>;
  /** Поточна довжина назви: лічильник зʼявляється, коли ліміт близько. */
  descriptionLength?: number;
}

/** Від скількох символів показуємо лічильник «N/200». */
export const DESCRIPTION_COUNT_FROM = 160;

export function ManualExpenseDescriptionSection({
  formId,
  descId,
  isSubmitting,
  showMerchantHints,
  merchantSuggestions,
  setDescFocused,
  setAiAppliedCategory,
  register,
  setValue,
  descriptionLength = 0,
}: ManualExpenseDescriptionSectionProps) {
  return (
    <div>
      <Label htmlFor={descId} optional>
        Назва
      </Label>
      <Input
        id={descId}
        placeholder="Назва"
        disabled={isSubmitting}
        maxLength={NAME_MAX_LEN}
        showCharCount={false}
        aria-controls={showMerchantHints ? `${formId}-merchants` : undefined}
        aria-autocomplete="list"
        {...register("description", {
          onBlur: () => setDescFocused(false),
        })}
        onFocus={() => setDescFocused(true)}
      />
      {/* Поле неконтрольоване (RHF), тож вбудований лічильник `Input` тут
          застряг би на «0/200»: рахуємо довжину самі й показуємо лише коли
          ліміт близько, щоб обрізання на 200 не було мовчазним. */}
      {descriptionLength >= DESCRIPTION_COUNT_FROM ? (
        <p
          className={
            descriptionLength >= NAME_MAX_LEN
              ? "mt-1 text-right text-style-caption tabular-nums text-danger-strong dark:text-danger"
              : "mt-1 text-right text-style-caption tabular-nums text-warning-strong dark:text-warning"
          }
          aria-live="polite"
          aria-atomic="true"
          aria-label={`${descriptionLength} з ${NAME_MAX_LEN} символів`}
        >
          {descriptionLength}/{NAME_MAX_LEN}
        </p>
      ) : null}
      {showMerchantHints && (
        <div
          id={`${formId}-merchants`}
          className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto"
          role="group"
          aria-label="Нещодавні продавці"
        >
          {merchantSuggestions.map((m) => (
            <button
              key={m.key}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setValue("description", m.name, { shouldDirty: true });
                // Якщо є впевнений підпис manual-категорії для цього
                // мерчанта — підставляємо його, щоб економити тапи.
                // suggestedManualCategory може бути Era 1/2/3 — upgradeCategory
                // нормалізує до slug.
                const suggestedRaw = m.suggestedManualCategory;
                const suggested =
                  suggestedRaw &&
                  CATEGORY_SLUGS.includes(upgradeCategory(suggestedRaw))
                    ? upgradeCategory(suggestedRaw)
                    : null;
                if (suggested) {
                  setValue("category", suggested, { shouldDirty: true });
                  // 6.3: surface the auto-applied category via an AI
                  // badge near the category section so users can see
                  // why their category changed and dismiss if wrong.
                  setAiAppliedCategory(suggested);
                }
              }}
              // Підказка мерчанта ніколи не «обрана» (поточну назву список
              // уже виключає), тож це необрана плитка ChoiceGroup sm. Сам
              // примітив не підходить: йому бракує onMouseDown, який
              // тримає фокус поля, поки підказки видно.
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-segment bg-panel px-3 text-style-label font-semibold text-text hover:bg-panelHi focus-ring motion-safe:transition-colors motion-safe:duration-fast"
              title={`${m.count} ${pluralTimes(m.count)} · ${formatMoney(m.total)}`}
            >
              {m.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
