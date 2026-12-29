/** Статус — Active. */
import { useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { hideMoneyText } from "../../../insights/hideMoneyText";
import { StoryShell } from "./StoryShell";
import type { Slide } from "../../types";
export function OverallSlide({ slide }: { slide: Slide }) {
  const hidden = useBalanceHidden();
  return (
    <StoryShell slide={slide}>
      <h2>Що робити далі</h2>
      <ol className="digest-advice">
        {slide.recommendations?.map((rec, i) => (
          <li key={i}>{hideMoneyText(rec, hidden)}</li>
        ))}
      </ol>
    </StoryShell>
  );
}
