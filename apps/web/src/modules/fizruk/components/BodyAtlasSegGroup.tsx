import { ChoiceGroup } from "@shared/components/ui/Choice";

/**
 * Режим і бік атласу: взаємовиключний вибір без пігулок. Трек із межею
 * контролу (`border-control`) і фоном сторінки, щоб необраний сегмент
 * (`bg-panel`) не зливався з панеллю картки й читався як кнопка.
 */
export function BodyAtlasSegGroup<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  return (
    <ChoiceGroup<T>
      ariaLabel={ariaLabel}
      className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-lg border border-control bg-bg p-0.5"
      items={options.map((option) => ({
        value: option.id,
        label: option.label,
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
