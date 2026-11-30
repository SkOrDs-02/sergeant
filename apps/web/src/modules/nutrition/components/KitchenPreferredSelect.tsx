/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Разовий вибір «Сьогодні готую в» на екрані рецептів (спека
 * `docs/work/specs/nutrition-kitchen-equipment.md`). Видно лише при
 * непорожній техніці; перший чип «Будь-чим» знімає вибір. Значення не
 * потрапляє в prefs: живе в стані `NutritionApp`, і `GeneratorCard` скидає
 * його при розмонтуванні. Іде в запит як `preferences.equipment.preferred`.
 */
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { FIELD_LABEL } from "@shared/components/ui/Input";
import {
  KITCHEN_EQUIPMENT_LABELS,
  canonicalizeEquipment,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { resolvePreferredEquipment } from "../lib/equipmentRequest";

const copy = messages.nutrition.kitchenEquipment;

/** Значення чипа «Будь-чим»: назва приладу порожньою не буває. */
const ANY = "";

interface KitchenPreferredSelectProps {
  prefs: NutritionPrefs;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  disabled?: boolean | undefined;
}

export function KitchenPreferredSelect({
  prefs,
  value,
  onChange,
  disabled,
}: KitchenPreferredSelectProps) {
  // Як і поля цілей: до першого pull вибір не приймаємо (data-59/60).
  const firstPullLoading = useFirstCloudPullPhase() === "loading";
  const { owned, custom } = canonicalizeEquipment(
    prefs.kitchenEquipment,
    prefs.kitchenEquipmentCustom,
  );
  const items = [
    { value: ANY, label: copy.preferredAny },
    ...owned.map((id) => ({
      value: id as string,
      label: KITCHEN_EQUIPMENT_LABELS[id],
    })),
    ...custom.map((name) => ({
      value: name,
      label: name,
    })),
  ];
  if (items.length <= 1) return null;
  const current = resolvePreferredEquipment(prefs, value) ?? ANY;
  return (
    <div>
      <div id="recipe-preferred-equipment" className={`${FIELD_LABEL} mb-1`}>
        {copy.preferredLabel}
      </div>
      <ChoiceGroup
        ariaLabelledBy="recipe-preferred-equipment"
        items={items}
        value={current}
        onChange={(v) => onChange(v === ANY ? null : v)}
        disabled={disabled || firstPullLoading}
      />
    </div>
  );
}
