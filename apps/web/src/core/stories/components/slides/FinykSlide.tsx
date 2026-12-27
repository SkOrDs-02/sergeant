/** Статус — Active. */
import { pluralUa } from "@sergeant/shared";
import { maskAmount, useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { Headline, StoryShell } from "./StoryShell";
import { StatRow } from "./StatRow";
import { fmtUah } from "../../formatters";
import type { FinykSlideData } from "../../types";

export function FinykSlide({ slide }: { slide: FinykSlideData }) {
  const hidden = useBalanceHidden();
  const { agg } = slide;
  if (!agg?.txCount) return <StoryShell slide={slide}>{null}</StoryShell>;
  const { totalSpent, totalIncome, txCount, topCategories } = agg;
  const net = totalIncome - totalSpent;
  return (
    <StoryShell slide={slide}>
      <Headline label="Витрати за тиждень">
        {maskAmount(fmtUah(totalSpent), hidden)}
      </Headline>
      <p>
        {txCount}{" "}
        {pluralUa(txCount, {
          one: "операція",
          few: "операції",
          many: "операцій",
        })}
      </p>
      {!hidden && (
        <>
          {topCategories.length > 0 && (
            <div className="digest-rows">
              {topCategories.slice(0, 3).map(({ name, amount }) => (
                <StatRow
                  key={name}
                  label={name}
                  value={fmtUah(amount)}
                  share={totalSpent > 0 ? amount / totalSpent : undefined}
                />
              ))}
            </div>
          )}
          <div className="digest-secondary">
            <StatRow label="Дохід" value={fmtUah(totalIncome)} />
            <StatRow
              label="Чистий потік"
              value={
                (net < 0 ? "−" : net > 0 ? "+" : "") + fmtUah(Math.abs(net))
              }
            />
          </div>
        </>
      )}
    </StoryShell>
  );
}
