// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateInsights } from "./insightsEngine";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../modules/fizruk/lib/sqliteReader";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "../../modules/finyk/lib/monoMirrorReader";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../modules/finyk/lib/sqliteReader";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T12:00:00Z"));
  localStorage.clear();
  __setFizrukSqliteCacheForTests({
    workouts: [0, 1, 2, 3].flatMap((week) =>
      Array.from({ length: 3 }, (_, i) => ({
        id: `w${week}-${i}`,
        startedAt: new Date(Date.UTC(2026, 9, 13 - 7 * week, 10)).toISOString(),
        endedAt: new Date(Date.UTC(2026, 9, 13 - 7 * week, 11)).toISOString(),
        items: [],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      })),
    ),
  });
  __setFinykMonoMirrorCacheForTests({ transactions: [] });
  __setFinykSqliteStateCacheForTests({
    manualExpenses: Array.from({ length: 8 }, (_, week) => ({
      id: `expense${week}`,
      date: new Date(Date.UTC(2026, 9, 13 - 7 * week))
        .toISOString()
        .slice(0, 10),
      amount: week < 4 ? 100 : 1000,
      category: "food",
      description: "Продукти",
    })),
  });
});
afterEach(() => {
  vi.useRealTimers();
  clearFizrukSqliteCache();
  clearFinykMonoMirrorCache();
  clearFinykSqliteCache();
});

it("uses canonical expenses with no legacy LS shards to calculate active-week spending", () => {
  expect(
    generateInsights().find((r) => r.id === "active_weeks_spending"),
  ).toMatchObject({ stat: "−90%" });
});

it("does not compare the current Kyiv week with completed weeks", () => {
  // Поточний тиждень ще триває: активних завершених три, для відсотка мало.
  vi.setSystemTime(new Date("2026-10-18T20:59:59Z"));
  expect(
    generateInsights().find((r) => r.id === "active_weeks_spending"),
  ).toMatchObject({
    stat: "",
    detail:
      "Тижнів із 3+ тренуваннями: 3, з меншою кількістю: 4. Замало, щоб робити висновок.",
  });
  vi.setSystemTime(new Date("2026-10-18T21:00:00Z"));
  expect(
    generateInsights().find((r) => r.id === "active_weeks_spending")?.stat,
  ).toBe("−90%");
});

it("constant daily spending never produces a Monday spike", () => {
  const start = Date.parse("2026-10-05T10:00:00Z");
  // 3 + 3 тренування, тиждень відпочинку і лише понеділок з четвертого тижня.
  const daily = Array.from({ length: 22 }, (_, i) => ({
    id: String(i),
    date: new Date(start + i * 86400000).toISOString().slice(0, 10),
    amount: 100,
    category: "food",
    description: "Обід",
  }));
  __setFinykSqliteStateCacheForTests({ manualExpenses: daily });
  vi.setSystemTime(new Date("2026-10-26T12:00:00Z"));
  expect(
    generateInsights().find((r) => r.id === "active_weeks_spending"),
  ).toBeUndefined();
});
