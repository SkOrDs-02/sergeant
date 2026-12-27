/** Статус — Active. */
import { pluralDays } from "@sergeant/shared";
import { StoryShell, Headline } from "./StoryShell";
import { fmtNum } from "../../formatters";
import type { NutritionSlideData } from "../../types";

const days = (n: number) => n + " " + pluralDays(n);
export function NutritionSlide({ slide }: { slide: NutritionSlideData }) {
  const { agg } = slide;
  if (!agg) return <StoryShell slide={slide}>{null}</StoryShell>;
  const { daysLogged, daysWithMeals, targetKcal } = agg;
  if (!daysLogged)
    return (
      <StoryShell slide={slide}>
        <Headline label={"Їжу записано за " + days(daysWithMeals)}>
          {agg.explicitZero ? "0\u202fккал" : "Калорійність невідома"}
        </Headline>
      </StoryShell>
    );
  return (
    <StoryShell slide={slide}>
      <Headline
        label={
          daysLogged === 1
            ? "Записи за 1 день"
            : "Середнє за " + days(daysLogged)
        }
      >
        {fmtNum(agg.avgKcal) + "\u202fккал"}
      </Headline>
      {daysWithMeals > daysLogged && (
        <p>
          Їжу записано за {days(daysWithMeals)}. До середнього увійшли лише дні
          з додатною сумою ккал.
        </p>
      )}
      <dl className="digest-macros">
        {(
          [
            ["Білки", agg.avgProtein],
            ["Жири", agg.avgFat],
            ["Вуглеводи", agg.avgCarbs],
          ] as const
        ).map(([key, x]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{fmtNum(x) + "\u202fг"}</dd>
          </div>
        ))}
      </dl>
      {targetKcal > 0 &&
        daysLogged === agg.daysInPeriod &&
        agg.incompleteDays === 0 && (
          <p className="digest-secondary">
            Середня денна ціль · {fmtNum(targetKcal) + "\u202fккал"}
          </p>
        )}
    </StoryShell>
  );
}
