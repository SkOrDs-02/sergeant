/**
 * Last validated: 2026-12-24
 * Status: Active
 *
 * Рядок списку з вибором: назва ліворуч, вибране праворуч, тап відкриває
 * системний список. Спільний для умов «Меню», рецептів і продукту комори.
 */
import type { ReactNode } from "react";
import { Select } from "@shared/components/ui/Select";
import { cn } from "@shared/lib/ui/cn";

interface SelectRowProps<V extends string> {
  id: string;
  label: ReactNode;
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (value: V) => void;
  disabled?: boolean | undefined;
  variant?: "default" | "ghost";
}

export function SelectRow<V extends string>({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
  variant = "ghost",
}: SelectRowProps<V>) {
  const ghost = variant === "ghost";

  return (
    <div className={cn("relative", ghost && "border-b border-line")}>
      <label
        htmlFor={id}
        className={cn(
          "pointer-events-none absolute top-1/2 z-1 -translate-y-1/2 text-style-body font-semibold text-text",
          ghost ? "left-0" : "left-3",
        )}
      >
        {label}
      </label>
      <div className={ghost ? "-mr-3" : undefined}>
        <Select
          id={id}
          variant={variant}
          className={cn(
            "h-[52px] text-muted [text-align-last:right]",
            ghost ? "pl-[6rem] hover:bg-transparent" : "pl-[5rem] pr-8",
          )}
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
