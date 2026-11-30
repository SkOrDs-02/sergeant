/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Блок «Моя техніка» (спека `docs/work/specs/nutrition-kitchen-equipment.md`).
 * Один контрол на розділ «Меню», як і `PantryModeSelect`: значення живе в
 * `prefs.kitchenEquipment` (13 приладів) і `prefs.kitchenEquipmentCustom`
 * (до 5 своїх) і керує ТРЬОМА генераторами: рецептами, денним і тижневим
 * планом. Порожній список означає «техніку не вказано», тобто без обмежень.
 *
 * AI-CONTEXT: 13 чипів займають місце, тож блок згорнутий за замовчуванням
 * і в згорнутому вигляді показує лише підсумок. Чипи списку це перемикачі
 * (`aria-pressed`); свій прилад це завжди «увімкнений» чип, який знімається
 * хрестиком. Дотик ≥44px на coarse pointer (`pointer-coarse:`).
 */
import {
  useId,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from "react";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { cn } from "@shared/lib/ui/cn";
import {
  KITCHEN_EQUIPMENT_CUSTOM_MAX,
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  KITCHEN_EQUIPMENT_LABELS,
  normalizeCustomEquipment,
  normalizeKitchenEquipment,
  type KitchenEquipmentId,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";

const copy = messages.nutrition.kitchenEquipment;

const CHIP_BASE = cn(
  "inline-flex min-h-9 pointer-coarse:min-h-[44px] items-center gap-1.5",
  "rounded-lg px-3 text-style-label font-semibold touch-manipulation focus-ring",
  "motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-50",
);

/** Позначений чип: заливка чорнилом, як в усіх виборах (мова станів v3.1). */
const chipClass = (on: boolean) =>
  cn(CHIP_BASE, on ? "bg-text text-bg" : "bg-panel text-text hover:bg-panelHi");

interface KitchenEquipmentSelectProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  disabled?: boolean | undefined;
}

export function KitchenEquipmentSelect({
  prefs,
  setPrefs,
  disabled,
}: KitchenEquipmentSelectProps) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [limitHit, setLimitHit] = useState(false);

  // `?? []`: prefs зі старих сховищ чи урізаних фікстур можуть не мати ключів.
  const owned = prefs.kitchenEquipment ?? [];
  const custom = prefs.kitchenEquipmentCustom ?? [];
  const count = owned.length + custom.length;

  const toggle = (id: KitchenEquipmentId) =>
    setPrefs((p) => ({
      ...p,
      kitchenEquipment: (p.kitchenEquipment ?? []).includes(id)
        ? (p.kitchenEquipment ?? []).filter((x) => x !== id)
        : normalizeKitchenEquipment([...(p.kitchenEquipment ?? []), id]),
    }));

  const removeCustom = (name: string) => {
    setLimitHit(false);
    setPrefs((p) => ({
      ...p,
      kitchenEquipmentCustom: (p.kitchenEquipmentCustom ?? []).filter(
        (x) => x !== name,
      ),
    }));
  };

  const addCustom = () => {
    if (!draft.trim()) return;
    if (custom.length >= KITCHEN_EQUIPMENT_CUSTOM_MAX) {
      setLimitHit(true);
      return;
    }
    setLimitHit(false);
    // Та сама нормалізація, що й на сервері: дублікат чи сміття просто зникає.
    setPrefs((p) => ({
      ...p,
      kitchenEquipmentCustom: normalizeCustomEquipment([
        ...(p.kitchenEquipmentCustom ?? []),
        draft,
      ]),
    }));
    setDraft("");
  };

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addCustom();
  };

  const summary =
    count > 0 ? copy.summary.replace("{n}", String(count)) : copy.summaryEmpty;

  return (
    <div>
      <button
        type="button"
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg text-left text-style-label font-semibold text-text focus-ring"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        {summary}
        <MorphChevron open={open} className="text-subtle" />
      </button>
      {open && (
        <div id={panelId} className="mt-1 grid gap-3">
          <span className="block text-style-caption text-muted">
            {copy.hint}
          </span>
          <div
            role="group"
            aria-label={copy.title}
            className="flex flex-wrap gap-2"
          >
            {KITCHEN_EQUIPMENT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={owned.includes(id)}
                disabled={disabled}
                className={chipClass(owned.includes(id))}
                onClick={() => toggle(id)}
              >
                {KITCHEN_EQUIPMENT_LABELS[id]}
              </button>
            ))}
            {custom.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed
                aria-label={copy.customRemoveAria.replace("{name}", name)}
                disabled={disabled}
                className={chipClass(true)}
                onClick={() => removeCustom(name)}
              >
                {name}
                <Icon name="close" size="sm" aria-hidden />
              </button>
            ))}
          </div>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Input
                size="sm"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setLimitHit(false);
                }}
                onKeyDown={onDraftKey}
                placeholder={copy.customPlaceholder}
                aria-label={copy.customAriaLabel}
                maxLength={KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX}
                showCharCount={false}
                disabled={disabled}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addCustom}
              disabled={disabled || !draft.trim()}
            >
              {copy.customAdd}
            </Button>
          </div>
          {limitHit && (
            <span role="status" className="block text-style-caption text-muted">
              {copy.customLimit}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
