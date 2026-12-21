import { memo } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { pluralUa } from "@sergeant/shared";

interface CapitalRowProps {
  networth: number;
  /** Валютні активи без курсу: у сумі їх немає, тож кажемо про це поруч. */
  excludedAssets: number;
  showBalance: boolean;
  onOpen?: (() => void) | undefined;
}

/**
 * Капітал одним рядком (рішення власника 2026-12-22): розклад на картки,
 * борги й найбільше джерело живе в «Активах», куди рядок і веде.
 */
export const CapitalRow = memo(function CapitalRow({
  networth,
  excludedAssets,
  showBalance,
  onOpen,
}: CapitalRowProps) {
  const copy = messages.finykRedesign;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      className="flex min-h-14 w-full items-center gap-3 rounded-lg border-y border-line py-2 text-left text-text focus-ring"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-style-body font-semibold">
          {copy.capital}
        </span>
        {excludedAssets > 0 && (
          <span className="block text-style-label text-muted">
            {copy.capitalNoRate.replace("{n}", String(excludedAssets)).replace(
              "{assets}",
              pluralUa(excludedAssets, {
                one: "валютного активу",
                few: "валютних активів",
                many: "валютних активів",
              }),
            )}
          </span>
        )}
      </span>
      <span className="shrink-0 text-style-body font-semibold">
        {showBalance ? <Money amount={networth} tone="inherit" /> : "••••"}
      </span>
      {onOpen && (
        <Icon
          name="chevron-right"
          size="sm"
          className="text-muted"
          aria-hidden
        />
      )}
    </button>
  );
});
