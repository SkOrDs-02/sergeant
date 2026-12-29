/** Статус — Active. */
import { messages } from "@shared/i18n/uk";
import type { ReactNode } from "react";
import { useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { hideMoneyText } from "../../../insights/hideMoneyText";
import type { Slide } from "../../types";
import { getWeekSeason } from "../../weekSeason";
import { StoryPrint } from "./StoryPrint";

export function StoryShell({
  slide,
  children,
}: {
  slide: Slide;
  children: ReactNode;
}) {
  const { kind } = slide;
  const hidden = useBalanceHidden();
  const ai = kind === "finyk" && hidden ? null : slide.ai;
  const strength =
    kind === "fizruk" &&
    slide.agg &&
    "topExercises" in slide.agg &&
    slide.agg.topExercises.length > 0;
  const week = getWeekSeason(slide.weekKey);
  return (
    <article className="digest-page">
      {kind !== "intro" && (
        <div className="digest-print">
          <StoryPrint
            kind={strength ? "strength" : kind === "overall" ? "final" : kind}
            season={week?.season ?? "neutral"}
          />
        </div>
      )}
      <div className="digest-facts">
        {children}
        {!children &&
          kind === "finyk" &&
          hidden &&
          (slide.ai?.summary || slide.ai?.comment) && (
            <p>{messages.hub.digestHidden}</p>
          )}
        {(ai?.summary || ai?.comment) && (
          <div className="digest-note">
            <span className="text-style-caption text-white/85">
              {messages.hub.digestAsOf}
            </span>
            {ai.summary && <p>{hideMoneyText(ai.summary, hidden)}</p>}
            {ai.comment && <p>{hideMoneyText(ai.comment, hidden)}</p>}
          </div>
        )}
        {!children && !slide.ai?.summary && !slide.ai?.comment && (
          <p>{messages.hub.digestNoRecords}</p>
        )}
      </div>
    </article>
  );
}
export function Headline({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="text-style-label">{label}</p>
      <h2>{children}</h2>
    </div>
  );
}
