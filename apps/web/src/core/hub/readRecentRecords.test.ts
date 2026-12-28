/** Status: Active */
import { it, expect, vi } from "vitest";
import { recentRecords } from "./readRecentRecords";
const data = vi.hoisted(() => ({
  checks: [] as string[],
  meals: {} as Record<string, unknown>,
  workouts: [] as unknown[],
}));
vi.mock("@routine/lib/routineStorage", () => ({
  loadRoutineState: () => ({
    habits: [{ id: "h", name: "Читати" }],
    completions: { h: data.checks },
  }),
}));
vi.mock("@nutrition/lib/nutritionStorage", () => ({
  loadNutritionLog: () => data.meals,
}));
vi.mock("@fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: () => ({ workouts: data.workouts }),
}));
vi.mock("@finyk/lib/sqliteReader", () => ({
  getCachedFinykSqliteState: () => ({
    manualExpenses: [
      {
        id: "x",
        description: "Кава",
        amount: 68.5,
        date: "2026-12-24T22:05:00Z",
        kind: "expense",
      },
    ],
  }),
}));
vi.mock("@finyk/lib/monoMirrorReader", () => ({
  getVisibleFinykMonoMirrorState: () => ({ transactions: [] }),
}));
const today = "2026-12-28";
const read = () =>
  recentRecords(["routine", "finyk", "nutrition", "fizruk"], today, today);
it("порожня історія не створює рядка, запланована звичка не ховає покупку", () => {
  expect(recentRecords(["routine"], today, today)).toEqual([]);
  expect(read()).toMatchObject([
    {
      name: "Кава",
      day: "2026-12-25",
      path: expect.stringContaining("manual_x"),
    },
  ]);
  expect(recentRecords(["finyk"], today, "2026-12-25")).toEqual([]);
  data.checks.push(today);
  expect(read()).toEqual([]);
  data.checks.pop();
  expect(read()).toHaveLength(1);
});
it("сьогоднішня їжа або тренування приховує попередні записи інших модулів", () => {
  data.meals[today] = { meals: [{ id: "meal" }] };
  expect(read()).toEqual([]);
  data.meals = {};
  data.workouts = [
    {
      id: "w",
      startedAt: "2026-12-28T12:00:00",
      endedAt: "2026-12-28T12:40:00",
      items: [],
    },
  ];
  expect(read()).toEqual([]);
  data.workouts = [];
});
