/** @vitest-environment jsdom */
/**
 * Рішення власника 2026-12-26 «Уся рекомендація»: висновок про калорії
 * звучить, лише коли не залежить від того, наскільки повно записано їжу.
 *
 * Профілі взято зі звіту наради: у Максима перерви в записах збігаються з
 * днями відпочинку, Оля їсть двічі на день і пише все. Обоє живуть 60 днів.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setFizrukSqliteCacheForTests } from "../../modules/fizruk/lib/sqliteReader";
import { __setNutritionSqliteCacheForTests } from "../../modules/nutrition/lib/sqliteReader";
import { workoutKcalInsight } from "../lib/insightsEngine";
import { computePairwiseCorrelations } from "../lib/chatActions/crossActions/dailySeries";
import { formatDailySeries } from "../lib/chatActions/crossActions/dailySeriesTool";
import { buildCrossModuleSeries, comparePairs } from "./digestCorrelations";

const DAYS = Array.from({ length: 60 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 9, 28 + i, 12));
  return d.toISOString().slice(0, 10);
});

/** Стала «випадковість»: ±10% без залежності від тренувань. */
const noise = (i: number) => 1 + (((i * 37) % 21) - 10) / 100;

type Meals = Record<string, number>;
const full = (kcal: number): Meals => ({
  breakfast: kcal * 0.3,
  lunch: kcal * 0.4,
  dinner: kcal * 0.3,
});
const twice = (kcal: number): Meals => ({
  lunch: kcal * 0.45,
  dinner: kcal * 0.55,
});

function seed(
  isWorkout: (i: number) => boolean,
  meals: (i: number, workout: boolean) => Meals,
) {
  const log = Object.fromEntries(
    DAYS.map((day, i) => [
      day,
      {
        meals: Object.entries(meals(i, isWorkout(i))).map(
          ([mealType, kcal]) => ({
            id: `${day}-${mealType}`,
            name: "страва",
            mealType,
            macros: { kcal, protein_g: kcal * 0.05, fat_g: 0, carbs_g: 0 },
          }),
        ),
      },
    ]),
  );
  __setNutritionSqliteCacheForTests({ log, waterLog: {} } as never);
  __setFizrukSqliteCacheForTests({
    dailyLog: [],
    workouts: DAYS.flatMap((day, i) =>
      isWorkout(i)
        ? [
            {
              id: `w-${day}`,
              startedAt: `${day}T09:00:00.000Z`,
              endedAt: `${day}T10:00:00.000Z`,
              items: [
                {
                  id: "i",
                  exerciseId: "squat",
                  sets: [{ id: "s", weightKg: 50, reps: 40 }],
                },
              ],
            },
          ]
        : [],
    ),
  } as never);
}

const everyOther = (i: number) => i % 2 === 0;

function kcalVerdicts() {
  const { notable, unsteady } = comparePairs(buildCrossModuleSeries());
  const isKcal = (p: { a: string; b: string }) => [p.a, p.b].includes("kcal");
  return {
    insight: workoutKcalInsight(),
    notable: notable.filter(isKcal),
    unsteady: unsteady.filter(isKcal),
  };
}

describe("висновки про калорії й повнота журналу", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
  });
  afterEach(() => {
    __setNutritionSqliteCacheForTests({ log: {}, waterLog: {} } as never);
    __setFizrukSqliteCacheForTests({ dailyLog: [], workouts: [] } as never);
    vi.useRealTimers();
  });

  it("Максим: 600 ккал трьома записами в дні відпочинку не стають висновком", () => {
    seed(everyOther, (i, w) =>
      w ? full(2000 * noise(i)) : { breakfast: 50, lunch: 500, dinner: 50 },
    );
    const { insight, notable, unsteady } = kcalVerdicts();
    expect(insight).toBeNull();
    expect(notable).toEqual([]);
    expect(unsteady.length).toBeGreaterThan(0);
  });

  it("Максим: чат каже, що звʼязок оцінити не можна, а не дає r", () => {
    seed(everyOther, (i, w) =>
      w ? full(2000 * noise(i)) : { breakfast: 50, lunch: 500, dinner: 50 },
    );
    const s = buildCrossModuleSeries();
    const out = formatDailySeries(s, computePairwiseCorrelations(s), "zero");
    const line = out
      .split("\n")
      .find(
        (l) =>
          /workout_volume.*kcal|kcal.*workout_volume/.test(l) &&
          l.includes("↔"),
      );
    expect(line).toContain("звʼязок оцінити не можна");
    expect(line).not.toContain("r=");
  });

  it("Оля: два прийоми на день дають ті самі висновки, що й три", () => {
    seed(everyOther, (i, w) => twice((w ? 2400 : 2000) * noise(i)));
    const two = kcalVerdicts();
    seed(everyOther, (i, w) => full((w ? 2400 : 2000) * noise(i)));
    const three = kcalVerdicts();
    expect(two.insight?.title).toMatch(
      /^У дні тренувань записано на .+ більше$/,
    );
    expect(two.insight).toEqual(three.insight);
    expect(two.notable.length).toBeGreaterThan(0);
    expect(two.notable).toEqual(three.notable);
  });

  it("повний журнал без справжньої різниці мовчить", () => {
    seed(everyOther, (i, w) => full((w ? 2060 : 2000) * noise(i * 5 + 3)));
    expect(kcalVerdicts().insight).toBeNull();
  });

  it("дієта на 1100 ккал не вимикає висновок", () => {
    seed(everyOther, (i, w) => twice((w ? 1300 : 1100) * noise(i)));
    expect(kcalVerdicts().insight).not.toBeNull();
  });

  it("справді вдвічі менше у відпочинок: показане число з усіх днів", () => {
    seed(everyOther, (i, w) => full((w ? 2000 : 1300) * noise(i)));
    expect(kcalVerdicts().insight?.stat).toMatch(/^\+(6|7)\d\d ккал$/);
  });

  it("забуті вечері в половині днів відпочинку не роздувають різницю", () => {
    seed(everyOther, (i, w) =>
      !w && i % 4 === 1
        ? { breakfast: 500 * noise(i), lunch: 720 * noise(i) }
        : full(2000 * noise(i)),
    );
    expect(kcalVerdicts().insight).toBeNull();
  });
});
