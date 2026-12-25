import { ChoiceGroup } from "@shared/components/ui/Choice";
import { messages } from "@shared/i18n";

const t = messages.finyk.savingsAssets;

export type SavingsKindChoice = "other" | "deposit" | "ovdp" | "fund";

const KINDS: readonly SavingsKindChoice[] = [
  "other",
  "deposit",
  "ovdp",
  "fund",
];

/**
 * Тип власного активу (спека `finyk-savings-assets.md`): «Інше» — стара
 * форма з ручною сумою, решта — рахунки з розрахунком вартості.
 */
export function SavingsKindPicker({
  value,
  onChange,
}: {
  value: SavingsKindChoice;
  onChange: (kind: SavingsKindChoice) => void;
}) {
  return (
    <div className="space-y-1">
      <ChoiceGroup<SavingsKindChoice>
        items={KINDS.map((k) => ({ value: k, label: t.kinds[k] }))}
        value={value}
        onChange={(kind) => {
          if (kind !== value) onChange(kind);
        }}
        ariaLabel={t.kindLabel}
        size="sm"
        className="grid grid-cols-4"
      />
      <p className="text-style-caption text-muted px-1">{t.kindHints[value]}</p>
    </div>
  );
}
