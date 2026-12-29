/**
 * Last validated: 2026-05-14
 * Status: Active
 */
/**
 * `<WorkoutStatTile>` — stat tile for the fizruk workout-summary sheet.
 *
 * Renders an uppercase eyebrow caption above a tabular-numbered value on
 * a subtle wash that adapts per theme via the `--c-fizruk-tile` /
 * `--c-fizruk-tile-border` CSS variables (light = cyan-800 wash on the
 * `bg-hero-cyan` summary header; dark = white wash on the dark panel
 * gradient). Replaces the `bg-teal-800/10 dark:bg-white/10 …` className
 * soup that used to be hand-rolled at three sibling call-sites in
 * `WorkoutFinishSheets`. See `docs/design/archive/dark-mode-audit.md` →
 * "→ new `WorkoutStatTile` primitive (WorkoutFinishSheets)".
 */
import { type ReactNode } from "react";
import { cn } from "@shared/lib/ui/cn";

export interface WorkoutStatTileProps {
  label: ReactNode;
  value: ReactNode;
  /**
   * Tile sizing. Use `lg` for hero numbers (e.g. exercise count) and
   * the default `sm` for shorter values that need a touch of breathing
   * room above them (durations, tonnages). Defaults to `sm`.
   */
  size?: "sm" | "lg";
  className?: string;
  /** Лише підсумок тренування масштабує значення разом із текстом. */
  scaleWithText?: boolean;
}

export function WorkoutStatTile({
  label,
  value,
  size = "sm",
  scaleWithText = false,
  className,
}: WorkoutStatTileProps) {
  return (
    <div className={cn("flex flex-col gap-1 py-2 text-left", className)}>
      <div className="text-style-body text-muted">{label}</div>
      <div
        className={cn(
          "font-medium text-text tabular-nums",
          scaleWithText
            ? "text-[1.125rem] min-w-0 max-w-full [overflow-wrap:anywhere]"
            : size === "lg"
              ? "text-lg"
              : "text-sm mt-0.5",
        )}
      >
        {value}
      </div>
    </div>
  );
}
