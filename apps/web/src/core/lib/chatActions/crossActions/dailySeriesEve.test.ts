// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { __setNutritionSqliteCacheForTests } from "../../../../modules/nutrition/lib/sqliteReader";
import { __setFizrukSqliteCacheForTests } from "../../../../modules/fizruk/lib/sqliteReader";
import { __setFinykSqliteStateCacheForTests } from "../../../../modules/finyk/lib/sqliteReader";
import { buildDailySeries } from "./dailySeries";

const range = { from: "2026-03-01", to: "2026-03-04", today: "2026-03-09" };
const meal = (time: string) => ({ id: time, name: "страва", time, macros: {} });

afterEach(() => {
  __setNutritionSqliteCacheForTests({ log: {}, waterLog: {} } as never);
  __setFizrukSqliteCacheForTests({ dailyLog: [], workouts: [] } as never);
  __setFinykSqliteStateCacheForTests({});
});

describe("метрики «напередодні»", () => {
  it("остання їжа стоїть у рядку наступного дня", () => {
    __setNutritionSqliteCacheForTests({
      log: {
        "2026-03-01": { meals: [meal("21:30"), meal("08:10")] },
        // Після обіду записів немає: вечері не записано, день невідомий.
        "2026-03-02": { meals: [meal("13:00")] },
        "2026-03-03": { meals: [meal("19:15")] },
      },
      waterLog: {},
    } as never);
    expect(buildDailySeries(["last_meal_eve"], range).raw).toEqual({
      last_meal_eve: [undefined, 21.5, undefined, 19.25],
    });
  });

  it("алкоголь напередодні, а доставка й заклади разом у свій день", () => {
    const spend = (date: string, category: string, amount: number) => ({
      id: `${date}-${category}`,
      date: `${date}T12:00:00.000Z`,
      description: "",
      amount,
      category,
      kind: "expense",
    });
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        spend("2026-03-01", "alcohol", 300),
        spend("2026-03-03", "alcohol", 200),
        spend("2026-03-02", "restaurant", 150),
        spend("2026-03-02", "delivery", 250),
      ],
    } as never);
    const { raw } = buildDailySeries(
      ["alcohol_eve", "eating_out_spending"],
      range,
    );
    expect(raw["alcohol_eve"]).toEqual([undefined, 300, 0, 200]);
    expect(raw["eating_out_spending"]?.[1]).toBe(400);
  });

  it("сон і енергія з того самого запису про тіло", () => {
    __setFizrukSqliteCacheForTests({
      workouts: [],
      dailyLog: [
        { id: "a", at: "2026-03-02T08:00:00", sleepHours: 7.5, energyLevel: 4 },
      ],
    } as never);
    const { raw } = buildDailySeries(["sleep", "energy"], range);
    expect(raw["sleep"]?.[1]).toBe(7.5);
    expect(raw["energy"]?.[1]).toBe(4);
    expect(raw["sleep"]?.[0]).toBeUndefined();
  });
});
