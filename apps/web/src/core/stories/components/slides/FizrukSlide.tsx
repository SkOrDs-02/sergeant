/** Статус — Active. */
import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { StoryShell, Headline } from "./StoryShell";
import { StatRow } from "./StatRow";
import { fmtNum } from "../../formatters";
import type { FizrukSlideData } from "../../types";

const volume = (v: number) =>
  fmtNum(v) + "\u202f" + messages.fizruk.workoutSummary.kgUnit;
export function FizrukSlide({ slide }: { slide: FizrukSlideData }) {
  const { agg } = slide;
  if (!agg?.workoutsCount) return <StoryShell slide={slide}>{null}</StoryShell>;
  const { workoutsCount, totalVolume, topExercises } = agg;
  return (
    <StoryShell slide={slide}>
      <Headline label="За тиждень">
        {workoutsCount}{" "}
        {pluralUa(workoutsCount, {
          one: "тренування",
          few: "тренування",
          many: "тренувань",
        })}
      </Headline>
      {totalVolume > 0 && <p>Обʼєм · {volume(totalVolume)}</p>}
      {topExercises.length > 0 && (
        <div className="digest-rows">
          {topExercises.slice(0, 3).map((ex) => (
            <StatRow
              key={ex.name}
              label={ex.name}
              value={ex.totalVolume > 0 ? volume(ex.totalVolume) : ""}
              share={
                totalVolume > 0 && ex.totalVolume > 0
                  ? ex.totalVolume / totalVolume
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </StoryShell>
  );
}
