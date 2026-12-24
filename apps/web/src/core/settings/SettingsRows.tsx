/** Status: Active */
import { useState, type ReactNode } from "react";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { cn } from "@shared/lib/ui/cn";

/**
 * Рядки налаштувань без картки: тумблер, перехід, розкриття стоять
 * впритул на спільних hairline і тримають один лівий край.
 */
export function SettingsRows({
  title,
  className,
  children,
}: {
  title?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "[&_[data-row]]:rounded-none [&_[data-row]]:border-line [&_[data-row]]:px-0",
        // Останню лінію малює сам розділ, друга поруч читалась би як збій.
        "[&>*:last-child]:border-b-0",
        className,
      )}
    >
      {title && (
        <h3 className="pb-1 text-style-label-lg font-semibold text-text">
          {title}
        </h3>
      )}
      {children}
    </div>
  );
}

/** Рядок, що відкриває деталі під собою. Праворуч поточний стан. */
export function SettingsDisclosure({
  title,
  caption,
  value,
  needsAttention = false,
  "data-testid": testId,
  children,
}: {
  title: string;
  caption?: string | undefined;
  value?: ReactNode;
  /** Стан, який людина має побачити без тапу: рядок уже розкритий. */
  needsAttention?: boolean;
  "data-testid"?: string | undefined;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? needsAttention;
  return (
    <DisclosureRow
      title={title}
      caption={caption}
      value={
        value != null && (
          <span className="text-style-label font-normal text-muted">
            {value}
          </span>
        )
      }
      data-testid={testId}
      open={open}
      onToggle={() => setChoice(!open)}
    >
      {children}
    </DisclosureRow>
  );
}
