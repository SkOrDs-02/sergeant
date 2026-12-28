/** Status: Active */
import type { ReactNode } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Icon } from "./Icon";

/** Рядок списку, що веде далі: назва, підказка, значення, шеврон. */
export function NavRow({
  title,
  caption,
  value,
  onClick,
  disabled = false,
  className,
}: {
  title: ReactNode;
  caption?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  /** Причину пиши в `caption`: сам вимкнений рядок нічого не пояснює. */
  disabled?: boolean | undefined;
  className?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "focus-ring flex min-h-[52px] w-full items-center gap-3 py-2 text-left",
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-style-body font-semibold text-text wrap-break-word">
          {title}
        </span>
        {caption && (
          <span className="block text-style-caption text-muted wrap-break-word">
            {caption}
          </span>
        )}
      </span>
      {value != null && (
        <span className="shrink-0 text-style-label tabular-nums text-muted">
          {value}
        </span>
      )}
      <Icon
        name="chevron-right"
        size="sm"
        aria-hidden
        className="shrink-0 text-muted"
      />
    </button>
  );
}
