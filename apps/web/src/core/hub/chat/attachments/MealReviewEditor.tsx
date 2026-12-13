/**
 * Status: Active
 *
 * Аркуш перевірки їжі з чату: прийом і список позицій фото (той самий
 * `PhotoItemsList`, що після фото страви в Харчуванні). Прибрана позиція
 * перераховує підсумок тією самою `sumMacrosNullable`, що й сервер.
 * Вантажиться ліниво разом із кодом Харчування.
 */
import { useId } from "react";
import { MEAL_TYPES, mealTypeByNow } from "@sergeant/nutrition-domain";
import { sumMacrosNullable } from "@sergeant/shared";
import { Label } from "@shared/components/ui/FormField";
import { Select } from "@shared/components/ui/Select";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { PhotoItemsList } from "../../../../modules/nutrition/components/PhotoItemsList";
import { fmtMacro } from "../../../../modules/nutrition/lib/nutritionFormat";
import type { AttachmentReviewEditorProps } from "./attachmentKinds";

export default function MealReviewEditor({
  card,
  onChange,
}: AttachmentReviewEditorProps) {
  const typeId = useId();
  const { record } = card;
  if (record.kind !== "meal" || !record.data) return null;
  const meal = record.data;
  const mealType = card.options?.["mealType"] ?? mealTypeByNow();
  const removeItem = (index: number) => {
    const items = meal.items.filter((_, i) => i !== index);
    // Порожній список не лишаємо, як і в Харчуванні.
    if (!items.length) return;
    const macros = sumMacrosNullable(items.map((i) => i.macros));
    onChange({ record: { ...record, data: { ...meal, items, macros } } });
  };
  return (
    <div className="grid grid-cols-1 gap-3">
      <div>
        <Label htmlFor={typeId}>{COPY.mealTypeLabel}</Label>
        <Select
          id={typeId}
          value={mealType}
          onChange={(e) =>
            onChange({ options: { ...card.options, mealType: e.target.value } })
          }
        >
          {MEAL_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
      </div>
      <PhotoItemsList
        items={meal.items}
        fmtMacro={fmtMacro}
        onRemoveItem={meal.items.length > 1 ? removeItem : undefined}
      />
    </div>
  );
}
