/** Статус — Active. */
import { StoryShell, Headline } from "./StoryShell";
import { StatRow } from "./StatRow";
import type { RoutineSlideData } from "../../types";

export function RoutineSlide({ slide }: { slide: RoutineSlideData }) {
  const { agg } = slide;
  if (!agg?.habitCount) return <StoryShell slide={slide}>{null}</StoryShell>;
  const top = agg.habits
    .filter((h) => h.total > 0)
    .sort((a, b) => b.completionRate - a.completionRate)
    .slice(0, 3);
  // Загальний відсоток уже враховує дробові цілі гнучких звичок.
  return (
    <StoryShell slide={slide}>
      {top.length ? (
        <>
          <Headline label="Виконано за планом">{agg.overallRate}%</Headline>
          <div className="digest-rows">
            {top.map((h, i) => (
              <StatRow
                key={h.name + i}
                label={h.name}
                value={h.done + " із " + h.total}
                share={h.completionRate / 100}
              />
            ))}
          </div>
        </>
      ) : (
        <p>Цього тижня немає запланованих повторень.</p>
      )}
    </StoryShell>
  );
}
