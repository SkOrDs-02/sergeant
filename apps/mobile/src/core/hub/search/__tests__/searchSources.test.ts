/** Статус: Активний. */
import { performSearch } from "../searchSources";

const mockReadTransactions = jest.fn();
const mockReadSubscriptions = jest.fn();
const mockReadWorkouts = jest.fn();
const mockReadMeals = jest.fn();
const mockReadHabits = jest.fn();

jest.mock("@/modules/finyk/lib/monoMirrorReader", () => ({
  getCachedFinykMonoMirrorState: () => mockReadTransactions(),
}));
jest.mock("@/modules/finyk/lib/sqliteReader", () => ({
  getCachedFinykSqliteState: () => mockReadSubscriptions(),
}));
jest.mock("@/modules/fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: () => mockReadWorkouts(),
}));
jest.mock("@/modules/nutrition/lib/sqliteReader", () => ({
  getCachedNutritionSqliteState: () => mockReadMeals(),
}));
jest.mock("@/modules/routine/lib/sqliteReader", () => ({
  getCachedSqliteRoutineState: () => mockReadHabits(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockReadTransactions.mockReturnValue({
    transactions: [],
  });
  mockReadSubscriptions.mockReturnValue({
    subscriptions: [],
  });
  mockReadWorkouts.mockReturnValue({
    workouts: [],
    customExercises: [],
  });
  mockReadMeals.mockReturnValue({
    log: {},
  });
  mockReadHabits.mockReturnValue({
    habits: [],
    refreshedAt: null,
  });
});

describe("performSearch SQLite sources", () => {
  it("keeps the four quick actions on a blank query without reading caches", () => {
    const hits = performSearch("  ");

    expect(hits.map((hit) => hit.title)).toEqual([
      "Додати витрату",
      "Почати тренування",
      "Додати звичку",
      "Додати прийом їжі",
    ]);
    expect(mockReadTransactions).not.toHaveBeenCalled();
    expect(mockReadMeals).not.toHaveBeenCalled();
  });

  it("finds workouts by exercises beyond the two shown in the result title", () => {
    mockReadWorkouts.mockReturnValue({
      workouts: [
        {
          id: "workout",
          items: [
            { nameUk: "Розминковий сет" },
            { nameUk: "Випади з вагою" },
            { nameUk: "Рідкісна вправа" },
          ],
        },
      ],
      customExercises: [],
    });

    expect(performSearch("рідкісна")).toContainEqual(
      expect.objectContaining({
        id: "fizruk_w_workout",
        title: "Розминковий сет, Випади з вагою",
        target: { kind: "module", moduleId: "fizruk" },
      }),
    );
  });

  it("finds catalog exercises before the workout cache is populated", () => {
    const hits = performSearch("жим лежачи");

    expect(hits).toContainEqual(
      expect.objectContaining({
        module: "fizruk",
        title: expect.stringMatching(/жим.*лежачи/i),
        subtitle: expect.stringContaining("з каталогу Фізрука"),
      }),
    );
  });

  it("finds custom exercises by muscles and supplies a label for missing details", () => {
    mockReadWorkouts.mockReturnValue({
      workouts: [],
      customExercises: [
        {
          id: "custom",
          name: { uk: "Власний рух", en: "" },
          muscles: { primary: ["плечі"], secondary: ["трицепс"] },
        },
        { id: "legacy" },
      ],
    });

    expect(performSearch("трицепс")).toContainEqual(
      expect.objectContaining({
        id: "fizruk_ex_custom",
        title: "Власний рух",
        subtitle: "плечі, трицепс",
      }),
    );
    expect(performSearch("власна вправа")).toContainEqual(
      expect.objectContaining({
        id: "fizruk_ex_legacy",
        title: "Вправа",
        subtitle: "Власна вправа",
      }),
    );
  });

  it("uses a note for an unnamed transaction and handles both timestamp units", () => {
    const time = new Date(2026, 5, 10, 12).getTime();
    mockReadTransactions.mockReturnValue({
      transactions: [
        { id: "ms", description: "Канцтовари", amount: -1250, time },
        {
          id: "s",
          note: "Канцтовари біля метро",
          amount: -3400,
          time: time / 1000,
        },
      ],
    });

    const hits = performSearch("канцтовари").filter(
      ({ module }) => module === "finyk",
    );
    expect(hits).toEqual([
      expect.objectContaining({
        id: "finyk_tx_ms",
        subtitle: expect.stringMatching(/12,50?.*2026-06-10/),
      }),
      expect.objectContaining({
        id: "finyk_tx_s",
        title: "Канцтовари біля метро",
        subtitle: expect.stringMatching(/34.*2026-06-10/),
      }),
    ]);
  });

  it("returns the newest meal when the same name appears on several days", () => {
    mockReadMeals.mockReturnValue({
      log: {
        "2026-06-10": {
          meals: [
            { id: "earlier", name: "Каша з яблуком", macros: { kcal: 250 } },
          ],
        },
        "2026-06-11": {
          meals: [
            { id: "latest", name: "Каша з яблуком", macros: { kcal: 300 } },
          ],
        },
      },
    });

    expect(
      performSearch("каша").filter(({ module }) => module === "nutrition"),
    ).toEqual([
      expect.objectContaining({
        id: "nutrition_m_latest",
        subtitle: "2026-06-11 · 300 ккал",
      }),
    ]);
  });

  it("limits differing meal results and keeps the latest day's entries first", () => {
    const meals = Array.from({ length: 11 }, (_, index) => ({
      id: `today-${index}`,
      name: `Перекус ${index}`,
      macros: { kcal: 180 },
    }));
    mockReadMeals.mockReturnValue({
      log: {
        "2026-06-10": { meals: [{ id: "older", name: "Перекус", macros: {} }] },
        "2026-06-11": { meals },
      },
    });

    expect(
      performSearch("перекус")
        .filter(({ module }) => module === "nutrition")
        .map(({ id }) => id),
    ).toEqual(meals.slice(0, 10).map(({ id }) => `nutrition_m_${id}`));
  });

  it("keeps the monthly cost in hryvnias and limits the finance result group", () => {
    mockReadSubscriptions.mockReturnValue({
      subscriptions: Array.from({ length: 12 }, (_, i) => ({
        id: `subscription-${i}`,
        name: `Планувальник ${i}`,
        monthlyCost: 149,
      })),
    });

    const hits = performSearch("планувальник").filter(
      ({ module }) => module === "finyk",
    );
    expect(hits).toHaveLength(10);
    expect(hits[0]).toEqual(
      expect.objectContaining({
        title: "Планувальник 0",
        subtitle: expect.stringMatching(/^Підписка · 149/),
      }),
    );
  });

  it("waits for the habits cache to load and then finds a named archived habit", () => {
    const habits = [
      { id: "old", name: "Виміряти тиск", emoji: "🩺", archived: true },
    ];
    mockReadHabits.mockReturnValue({ habits, refreshedAt: null });

    expect(
      performSearch("тиск").some(({ module }) => module === "routine"),
    ).toBe(false);

    mockReadHabits.mockReturnValue({
      habits,
      refreshedAt: Date.now(),
    });
    expect(performSearch("тиск")).toContainEqual(
      expect.objectContaining({
        id: "routine_h_old",
        title: "🩺 Виміряти тиск",
        subtitle: "Архівовано",
      }),
    );
  });
});
