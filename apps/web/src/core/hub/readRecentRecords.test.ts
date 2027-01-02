/** Status: Active */
import { it, expect, vi } from "vitest";
import { recentRecords } from "./readRecentRecords";
const data = vi.hoisted(() => ({
  checks: [] as string[],
  hidden: [] as string[],
  bank: [] as unknown[],
  meals: {} as Record<string, unknown>,
  workouts: [] as unknown[],
  refreshedAt: "2026-12-28T09:00:00.000Z" as string | null,
}));
vi.mock("@routine/lib/routineStorage", () => ({
  loadRoutineState: () => ({
    habits: [
      { id: "h", name: "Читати" },
      { id: "new-habit", name: "Гуляти" },
    ],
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
    refreshedAt: data.refreshedAt,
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
  { instant: "2026-12-26T19:00:00Z", expected: ["finyk-valid"] },
  { instant: "2026-12-27T22:15:00Z", expected: [] },
])(
  "пошкоджений час не заважає вибрати операцію від $instant за київською добою",
  ({ instant, expected }) => {
    data.bank = [
      {
        id: "future",
        time: Date.parse("2026-12-29T08:00:00Z") / 1000,
        amount: -500,
      },
      {
        id: "corrupted-date",
        time: Number.MAX_SAFE_INTEGER,
        amount: -500,
        description: "Операція без читаної дати",
      },
      {
        id: "valid",
        time: Date.parse(instant) / 1000,
        amount: -1000,
        currencyCode: 980,
      },
      {
        id: "older",
        time: Date.parse("2026-12-25T20:00:00Z") / 1000,
        amount: -500,
      },
    ];
    try {
      expect(read().map((row) => row.id)).toEqual(expected);
    } finally {
      data.bank = [];
    }
  },
);

it("порожній новіший день не ховає прийом їжі без назви й тренування без вправ", () => {
  data.meals = {
    "2026-12-27": { meals: [] },
    "2026-12-26": {
      meals: [{ id: "legacy", name: "", time: "", macros: { kcal: null } }],
    },
  };
  data.workouts = [
    {
      id: "future",
      startedAt: "2026-12-29T08:00:00",
      endedAt: "2026-12-29T08:30:00",
      items: [],
    },
    {
      id: "legacy",
      startedAt: "2026-12-25T18:00:00",
      endedAt: "2026-12-25T18:30:00",
      items: [],
    },
  ];
  try {
    expect(recentRecords(["nutrition", "fizruk"], today, today)).toEqual([
      {
        id: "nutrition-legacy",
        day: "2026-12-26",
        name: "Прийом їжі",
        detail: "Прийом їжі",
      },
      {
        id: "fizruk-legacy",
        day: "2026-12-25",
        name: "Тренування",
        detail: "Тренування завершено",
      },
    ]);
  } finally {
    data.meals = {};
    data.workouts = [];
  }
});

it("чекає на кеш прихованих операцій перед показом даних Фініка", () => {
  const refreshedAt = data.refreshedAt;
  data.refreshedAt = null;
  data.bank = [{ id: "pending", time: 1_798_283_600, amount: -120 }];
  try {
    expect(read()).toEqual([]);
  } finally {
    data.refreshedAt = refreshedAt;
    data.bank = [];
  }
});

it("показує останній минулий запис кожного модуля в порядку дат", () => {
  data.checks = ["2026-12-26", "2026-12-29", "2026-12-21"];
  data.meals = {
    "2026-12-27": {
      meals: [
        { id: "morning", name: "Сніданок", time: "08:30" },
        { id: "evening", name: "Вечеря", time: "19:15", macros: { kcal: 420 } },
        { id: "midday", name: "Обід", time: "13:20" },
      ],
    },
    "2026-12-26": { meals: [{ id: "old", time: "22:00" }] },
  };
  data.workouts = [
    { id: "broken", startedAt: "невідома дата", endedAt: today, items: [] },
    {
      id: "last",
      startedAt: "2026-12-24T11:00:00",
      endedAt: "2026-12-24T11:40:00",
      items: [{ nameUk: "Присідання" }, { nameUk: "Тяга" }],
    },
  ];
  try {
    expect(read().map(({ id, day, detail }) => [id, day, detail])).toEqual([
      ["nutrition-evening", "2026-12-27", "19:15 · 420 ккал"],
      ["routine-h", "2026-12-26", "Звичку виконано"],
      ["finyk-manual_x", "2026-12-25", "-68,50 ₴"],
      ["fizruk-last", "2026-12-24", "Присідання, Тяга"],
    ]);
  } finally {
    data.checks = [];
    data.meals = {};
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
  {
    amount: -1000,
    operationAmount: -42000,
    currencyCode: 980,
    accountCurrencyCode: 392,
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
