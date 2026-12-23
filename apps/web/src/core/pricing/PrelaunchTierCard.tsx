/** Status: Active */
import { Badge } from "@shared/components/ui/Badge";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { useLocale } from "@shared/i18n/useLocale";
import { TierFeatureList } from "./TierFeatureList";
import type { Tier } from "./pricingTiers";

/**
 * Картка тарифу, поки Premium ще не продається. Free показує ліміти, Premium
 * займає один рядок зі словом «Скоро», решта розкривається.
 */
export function PrelaunchTierCard({
  tier,
  isCurrent,
  ctaLabel,
  ctaDisabled,
  onCta,
}: {
  tier: Tier;
  isCurrent: boolean;
  ctaLabel: string;
  ctaDisabled: boolean;
  onCta: () => void;
}) {
  const t = useLocale().messages.pricing;
  const isPremium = tier.id === "premium";
  return (
    <Card
      as="article"
      padding="lg"
      className="flex flex-col gap-3"
      aria-current={isCurrent ? "true" : undefined}
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 className="text-style-title text-text">{tier.name}</h3>
          <span className="text-style-title tabular-nums text-text">
            {tier.price}
          </span>
        </div>
        <p className="text-style-label text-muted">{tier.tagline}</p>
      </header>

      {!isPremium && (
        <TierFeatureList features={tier.features.filter((f) => f.limit)} />
      )}
      <details>
        <summary className="min-h-11 py-3 cursor-pointer text-style-label font-semibold text-text focus-ring">
          {isPremium ? t.futureFeatures : t.otherFeatures}
        </summary>
        <TierFeatureList
          features={
            isPremium ? tier.features : tier.features.filter((f) => !f.limit)
          }
        />
        {isPremium && (
          <p className="mt-3 text-style-caption text-muted">{tier.cadence}</p>
        )}
      </details>

      {isCurrent ? (
        <Badge
          data-testid="current-plan-badge"
          variant="accent"
          tone="soft"
          size="sm"
          className="self-start"
        >
          {t.cta.currentPlan}
        </Badge>
      ) : (
        <Button
          variant={isPremium ? "outline" : "solid"}
          size="md"
          onClick={onCta}
          disabled={ctaDisabled}
        >
          {ctaLabel}
        </Button>
      )}
    </Card>
  );
}
