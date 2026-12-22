import { memo, type ReactNode } from "react";
import { SectionHeading } from "@shared/components/ui/SectionHeading";

interface AnalyticsSectionProps {
  title: string;
  /** Одне речення під заголовком: як читати блок. */
  hint?: string | undefined;
  children: ReactNode;
  "data-testid"?: string;
}

// Секція без власної панелі: рядки розділяють лінії. memo, бо пропси прості
// й сусідні оновлення сторінки її не стосуються.
export const AnalyticsSection = memo(function AnalyticsSection({
  title,
  hint,
  children,
  ...rest
}: AnalyticsSectionProps) {
  return (
    <section {...rest}>
      <SectionHeading as="h2" size="lg">
        {title}
      </SectionHeading>
      {hint && <p className="text-style-caption text-muted">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
});
