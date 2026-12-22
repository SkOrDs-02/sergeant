/** Status: Active */
import type { ReactNode } from "react";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { cn } from "@shared/lib/ui/cn";

/**
 * Рядок списку: назва, одна підказка, сума. Тап розгортає деталі й дії
 * під рядком, тож список лишається коротким.
 */
export function DisclosureRow({
  title,
  caption,
  captionTone = "muted",
  value,
  prompt,
  open,
  onToggle,
  children,
  "data-testid": testId,
}: {
  title: ReactNode;
  caption?: ReactNode;
  captionTone?: "muted" | "warning" | "danger";
  value?: ReactNode;
  /** Дія словами замість шеврона: «Вказати курс», «Додати». */
  prompt?: string | undefined;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  "data-testid"?: string | undefined;
}) {
  return (
    <div className="border-b border-line" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left focus-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-style-body font-semibold text-text wrap-break-word">
            {title}
          </span>
          {caption && (
            <span
              className={cn(
                "block text-style-caption",
                captionTone === "muted" && "text-muted",
                captionTone === "warning" &&
                  "text-warning-strong dark:text-warning",
                captionTone === "danger" &&
                  "text-danger-strong dark:text-danger",
              )}
            >
              {caption}
            </span>
          )}
        </span>
        {value != null && (
          <span className="shrink-0 text-style-body font-semibold tabular-nums text-text">
            {value}
          </span>
        )}
        {prompt && !open ? (
          <span className="shrink-0 text-style-label font-semibold text-text">
            {prompt}
          </span>
        ) : (
          <MorphChevron open={open} className="shrink-0 text-muted" />
        )}
      </button>
      <div hidden={!open} className="space-y-3 pb-4 pt-1">
        {children}
      </div>
    </div>
  );
}
