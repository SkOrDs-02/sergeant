/** Status: Active */
import { it, expect, vi } from "vitest";
import { recentRecords } from "./readRecentRecords";
const data = vi.hoisted(() => ({
  checks: [] as string[],
  hidden: [] as string[],
  bank: [] as unknown[],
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
    hiddenTransactions: data.hidden,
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
  getVisibleFinykMonoMirrorState: () => ({ transactions: data.bank }),
}));
const today = "2026-12-28";
const read = () =>
  recentRecords(["routine", "finyk", "nutrition", "fizruk"], today, today);
it("порожня історія не створює рядка, запланована звичка не ховає покупку", () => {
  expect(recentRecords(["routine"], today, today)).toEqual([]);
  expect(read()).toMatchObject([
    {
      name: "Кава",
      detail: "-68,50 ₴",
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

it("приховані банківські й ручні операції не потрапляють на Головну", () => {
  data.bank = [
    {
      id: "bank",
      time: Date.parse("2026-12-26T12:00Z") / 1000,
      amount: -5000,
      description: "Прихована",
    },
  ];
  data.hidden = ["bank", "manual_x"];
  try {
    expect(read()).toEqual([]);
  } finally {
    data.hidden = [];
    data.bank = [];
  }
});
it("поточне тренування не ховає історію", () => {
  data.workouts = [{ id: "w", startedAt: today + "T12:00:00", items: [] }];
  try {
    expect(read()).toHaveLength(1);
  } finally {
    data.workouts = [];
  }
});

it.each([
  {
    amount: -42000,
    operationAmount: -1000,
    currencyCode: 840,
    accountCurrencyCode: 980,
    expected: "-420 ₴",
  },
  {
    amount: -1000,
    operationAmount: -42000,
    currencyCode: 980,
    accountCurrencyCode: 840,
    expected: "-10 $",
  },
  {
    amount: -1000,
    operationAmount: -42000,
    currencyCode: 980,
    expected: "-10 ¤",
  },
])("показує валюту списання з картки ($expected)", ({ expected, ...tx }) => {
  data.bank = [
    { id: "fx", time: Date.parse("2026-12-26T12:00Z") / 1000, ...tx },
  ];
  try {
    expect(read()[0]?.detail).toBe(expected);
  } finally {
    data.bank = [];
  }
});
