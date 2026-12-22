import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { Card } from "@shared/components/ui/Card";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { Money } from "@shared/components/ui/Money";
import { formatMoney } from "@sergeant/shared";

const t = finykPagesMessages.analysis;

interface AnalyticsSummaryProps {
  title: string;
  loading: boolean | undefined;
  summary: { spent: number; income: number };
  /** Різниця витрат до бази в гривнях; `null`, коли порівняти немає з чим. */
  diff: number | null;
  /** «за ті самі дні листопада». */
  base: string;
  /** Чому порівняння немає; порожньо, коли сказати нічого. */
  noComparison?: string | undefined;
  showBalance: boolean;
}

function comparisonLine(diff: number, base: string, showBalance: boolean) {
  const rounded = Math.round(diff);
  if (rounded === 0) return t.same.replace("{base}", base);
  const less = rounded < 0;
  const phrase = showBalance
    ? (less ? t.lessBy : t.moreBy).replace(
        "{amount}",
        formatMoney(Math.abs(rounded)),
      )
    : less
      ? t.less
      : t.more;
  return phrase.replace("{base}", base);
}

/** Підсумок періоду: витрати, порівняння одним реченням, дохід і різниця. */
export function AnalyticsSummary({
  title,
  loading,
  summary,
  diff,
  base,
  noComparison,
  showBalance,
}: AnalyticsSummaryProps) {
  // Різниця з уже округлених складових: інакше 45 000 − 31 493 давало
  // «+13 508» через окреме округлення 13 507,50.
  const balance = Math.round(summary.income) - Math.round(summary.spent);
  const line =
    diff === null ? noComparison : comparisonLine(diff, base, showBalance);
  return (
    <Card
      as="section"
      aria-label={title}
      prominence="hero"
      tone="finyk"
      padding="md"
      className="text-text"
    >
      <p className="text-style-overline text-finyk-tint-label">{title}</p>
      {loading ? (
        <Skeleton className="mt-2 h-10 w-40 rounded-lg" />
      ) : (
        <>
          <p className="mt-1 text-style-display">
            {showBalance ? (
              <Money amount={summary.spent} tone="inherit" />
            ) : (
              "••••"
            )}
          </p>
          {line && <p className="mt-1 text-style-label font-medium">{line}</p>}
          <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-style-label font-semibold tabular-nums">
            <span>
              {messages.finykRedesign.income}{" "}
              {showBalance ? (
                <Money amount={summary.income} tone="inherit" />
              ) : (
                "••••"
              )}
            </span>
            <span>
              {t.difference}{" "}
              {showBalance ? (
                <Money amount={balance} signed tone="inherit" />
              ) : (
                "••••"
              )}
            </span>
          </p>
        </>
      )}
    </Card>
  );
}
