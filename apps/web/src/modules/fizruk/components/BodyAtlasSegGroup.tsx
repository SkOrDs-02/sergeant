import { ChoiceGroup } from "@shared/components/ui/Choice";

/**
 * Режим і бік атласу: radiogroup у вигляді `Segmented`, як вкладки інших
 * модулів (рішення власника 2026-12-14: один стиль перемикачів скрізь).
 */
export function BodyAtlasSegGroup<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  stretch = false,
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  /** На всю ширину: частки однакові. */
  stretch?: boolean;
}) {
  return (
    <ChoiceGroup<T>
      ariaLabel={ariaLabel}
      variant="segment"
      {...(stretch ? { className: "[&>*]:flex-1" } : {})}
      items={options.map((option) => ({
        value: option.id,
        label: option.label,
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
