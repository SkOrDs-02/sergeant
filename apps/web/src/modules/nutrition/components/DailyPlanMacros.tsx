/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { FIELD_LABEL } from "@shared/components/ui/Input";
import { Measure } from "@shared/components/ui/Measure";
import {
  ATWATER_KCAL_PER_G,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

// Мова H: співвідношення макро читається довжиною сегмента, а не кольором.
// Усі три в hue даних модуля, різна прозорість; легенда несе слова.
const SEGMENT_OPACITY = ["opacity-100", "opacity-60", "opacity-40"] as const;

/**
 * Відсотки цілими, сума рівно 100: метод найбільшого залишку. Раніше третє
 * число рахувалось як `100 − Б − Ж`, тож уся похибка округлення лягала на
 * вуглеводи (26/29/45 замість чесних 26/29/46).
 */
export function largestRemainderPercents(parts: number[]): number[] {
  const total = parts.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return parts.map(() => 0);
  const exact = parts.map((p) => (p / total) * 100);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, rem: v - Math.floor(v) }))
    // Рівні залишки розв'язує порядок макро (Б, Ж, В): результат стабільний.
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] = (floors[i] ?? 0) + 1;
    left -= 1;
  }
  return floors;
}

export function MacroRatioBar({ prefs }: { prefs: NutritionPrefs }) {
  const prot = prefs.dailyTargetProtein_g ?? 0;
  const fat = prefs.dailyTargetFat_g ?? 0;
  const carb = prefs.dailyTargetCarbs_g ?? 0;
  if (!(prot > 0) && !(fat > 0) && !(carb > 0)) return null;

  const protKcal = prot * ATWATER_KCAL_PER_G.protein;
  const fatKcal = fat * ATWATER_KCAL_PER_G.fat;
  const carbKcal = carb * ATWATER_KCAL_PER_G.carbs;

  const [pctP, pctF, pctC] = largestRemainderPercents([
    protKcal,
    fatKcal,
    carbKcal,
  ]) as [number, number, number];

  const segments = [pctP, pctF, pctC];

  return (
    <div className="space-y-1.5">
      <div className={FIELD_LABEL}>Частки білків, жирів і вуглеводів</div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-[3px]">
        {segments.map(
          (pct, i) =>
            pct > 0 && (
              <div
                key={i}
                className={`bg-chart-nutrition ${SEGMENT_OPACITY[i]}`}
                style={{ width: `${pct}%` }}
              />
            ),
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="flex items-center gap-1 text-style-caption text-muted">
          <span
            className={`h-2 w-2 rounded-[3px] bg-chart-nutrition ${SEGMENT_OPACITY[0]}`}
          />{" "}
          Б <Measure value={pctP} unit="%" /> ·{" "}
          <Measure value={prot} unit="г" /> ·{" "}
          <Measure value={Math.round(protKcal)} unit="ккал" />
        </span>
        <span className="flex items-center gap-1 text-style-caption text-muted">
          <span
            className={`h-2 w-2 rounded-[3px] bg-chart-nutrition ${SEGMENT_OPACITY[1]}`}
          />{" "}
          Ж <Measure value={pctF} unit="%" /> · <Measure value={fat} unit="г" />{" "}
          · <Measure value={Math.round(fatKcal)} unit="ккал" />
        </span>
        <span className="flex items-center gap-1 text-style-caption text-muted">
          <span
            className={`h-2 w-2 rounded-[3px] bg-chart-nutrition ${SEGMENT_OPACITY[2]}`}
          />{" "}
          В <Measure value={pctC} unit="%" /> ·{" "}
          <Measure value={carb} unit="г" /> ·{" "}
          <Measure value={Math.round(carbKcal)} unit="ккал" />
        </span>
      </div>
    </div>
  );
}
