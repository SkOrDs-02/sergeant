/** Status: Active */
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { useLocale } from "@shared/i18n/useLocale";
import type { Feature } from "./pricingTiers";

/** Рядки тарифу. `inkTone` задають лише на чорнильній Premium-картці. */
export function TierFeatureList({
  features,
  inkTone,
}: {
  features: ReadonlyArray<Feature>;
  inkTone?: string | undefined;
}) {
  const t = useLocale().messages.pricing;
  const subtleTone = inkTone ?? "text-subtle";
  return (
    <ul className="space-y-2 grow">
      {features.map((f) => {
        const excluded = f.included === false;
        return (
          <li
            key={f.label}
            className={cn(
              "flex items-start gap-2 text-style-label",
              excluded ? subtleTone : (inkTone ?? "text-text"),
            )}
          >
            <Icon
              name={excluded ? "close" : "check"}
              size="md"
              className={cn(
                "mt-0.5 shrink-0",
                excluded ? subtleTone : (inkTone ?? "text-brand-strong"),
              )}
            />
            <span className="min-w-0">
              {/* Іконка декоративна (`Icon` без `title` йде
                  `aria-hidden`), тож стан рядка озвучує текст. */}
              <span className="sr-only">
                {excluded ? t.features.excludedSr : t.features.includedSr}{" "}
              </span>
              <span>{f.label}</span>
              {f.limit ? (
                <span className={cn("block text-style-caption", subtleTone)}>
                  {f.limit}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
