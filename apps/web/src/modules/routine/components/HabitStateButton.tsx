import type { ButtonHTMLAttributes } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";

/** Доступне імʼя заблокованого кружка майбутнього дня. */
export const FUTURE_DAY_LABEL = "Відмітити можна в сам день";

/** Кружок — стан звички; 26px всередині зони натиску 44×44. */
export function HabitStateButton({
  completed,
  paused = false,
  futureDay = false,
  skipped = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  completed: boolean;
  /** «Не зміг»: тап веде до звіту, а не ставить відмітку. */
  skipped?: boolean;
  paused?: boolean;
  /**
   * День у майбутньому. Постановку відмітки домен відхиляє мовчки
   * (`applyToggleHabitCompletion`), тож без цього кружок виглядав живим,
   * а тап не робив нічого. Знімати вже наявну відмітку дозволено, тому
   * для `completed` проп ігнорується.
   */
  futureDay?: boolean;
}) {
  const locked = futureDay && !completed && !skipped;
  return (
    <button
      {...props}
      type="button"
      disabled={locked || props.disabled}
      aria-label={locked ? FUTURE_DAY_LABEL : props["aria-label"]}
      className={cn(
        "focus-ring flex h-11 w-11 shrink-0 items-center justify-center",
        locked && "cursor-not-allowed opacity-50",
        className,
      )}
      aria-pressed={skipped ? undefined : completed}
      data-habit-state={
        paused
          ? "pause"
          : completed
            ? "done"
            : skipped
              ? "skip"
              : locked
                ? "future"
                : "open"
      }
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-[26px] w-[26px] items-center justify-center rounded-full border",
          paused
            ? "border-dashed border-muted"
            : completed
              ? "border-text bg-text text-bg"
              : skipped
                ? "border-dashed border-muted text-muted"
                : "border-muted",
        )}
      >
        {completed ? (
          <Icon name="check" size="sm" aria-hidden />
        ) : skipped ? (
          <Icon name="minus" size="sm" aria-hidden />
        ) : null}
      </span>
    </button>
  );
}
