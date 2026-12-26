/**
 * Last validated: 2026-12-24
 * Status: Active
 *
 * Рядок списку з вибором: назва ліворуч, вибране праворуч, тап відкриває
 * системний список. Спільний для умов «Меню», рецептів і продукту комори.
 */
import type { ReactNode } from "react";
import { Select } from "@shared/components/ui/Select";

interface SelectRowProps<V extends string> {
  id: string;
  label: ReactNode;
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (value: V) => void;
  disabled?: boolean | undefined;
}

export function SelectRow<V extends string>({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
}: SelectRowProps<V>) {
  return (
    <div className="relative border-b border-line">
      <label
        htmlFor={id}
        className="pointer-events-none absolute left-0 top-1/2 z-1 -translate-y-1/2 text-style-body font-semibold text-text"
      >
        {label}
      </label>
      <div className="-mr-3">
        <Select
          id={id}
          variant="ghost"
          className="h-[52px] pl-[6rem] text-muted hover:bg-transparent [text-align-last:right]"
          value={value}
          onChange={(e) => onChange(e.target.value as V)}
          disabled={disabled}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
