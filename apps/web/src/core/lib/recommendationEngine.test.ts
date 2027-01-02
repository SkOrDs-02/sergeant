// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Habit } from "@sergeant/routine-domain";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  __setRoutineSqliteStateCacheForTests,
  __setRoutineSqliteCompletionsCacheForTests,
  clearSqliteRoutineStateCache,
  clearSqliteCompletionsCache,
} from "@routine/lib/sqliteReader";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "@fizruk/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "@nutrition/lib/sqliteReader";
import { generateRecommendations } from "./recommendationEngine";

// ── Mirror mock ──────────────────────────────────────────────────────────────
// Dualwrite-teardown Phase 3: bank transactions are now sourced from the Mono
// mirror reader. Tests provide transactions via this mock; `setLS` routes
// "finyk_tx_cache" writes here instead of localStorage.
const mockMirrorTxsRec: Array<Record<string, unknown>> = [];
vi.mock("../../modules/finyk/lib/monoMirrorReader", () => {
  const state = () => ({
    transactions: mockMirrorTxsRec,
    accounts: [],
    refreshedAt: mockMirrorTxsRec.length > 0 ? new Date().toISOString() : null,
  });
  // recommendationEngine читає visible-геттер; у моку обидва — один стан.
  return {
    getCachedFinykMonoMirrorState: state,
    getVisibleFinykMonoMirrorState: state,
  };
});
// ─────────────────────────────────────────────────────────────────────────────

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Stage 8 tombstone: hub_routine_v1 / fizruk_workouts_v1 / nutrition_log_v1 /
// nutrition_prefs_v1 are drained on boot and read from the SQLite warm caches.
// Route those seeds into the warm caches so the existing fixtures keep working
// unchanged; every other key (finyk_*) stays real localStorage. Nutrition log +
// prefs accumulate because the seeder replaces the whole cache on each call.
let nutritionSeed: {
  log?: unknown;
  prefs?: unknown;
  goalPeriods?: unknown;
} = {};

function setLS(key: string, value: unknown) {
  switch (key) {
    case "finyk_tx_cache": {
      // Route to mirror mock — supports both { txs: [...] } and bare-array shapes
      // for backward-compat with test fixtures written before Phase 3.
      mockMirrorTxsRec.length = 0;
      const txs = Array.isArray(value)
        ? value
        : ((value as { txs?: unknown[] } | null)?.txs ?? []);
      mockMirrorTxsRec.push(...(txs as Array<Record<string, unknown>>));
      return;
    }
    case "hub_routine_v1": {
      const v = (value ?? {}) as {
        habits?: Array<{ id: string }>;
        completions?: Record<string, string[]>;
      };
      const habits = v.habits ?? [];
      __setRoutineSqliteStateCacheForTests({
        habits: habits as unknown as Habit[],
        habitOrder: habits.map((h) => h.id),
      });
      __setRoutineSqliteCompletionsCacheForTests({
        completions: v.completions ?? {},
      });
      return;
    }
    case "fizruk_workouts_v1": {
      const workouts = Array.isArray(value)
        ? value
        : ((value as { workouts?: unknown[] } | null)?.workouts ?? []);
      __setFizrukSqliteCacheForTests({
        workouts: workouts as unknown as Workout[],
      });
      return;
    }
    case "nutrition_log_v1":
      nutritionSeed.log = value;
      __setNutritionSqliteCacheForTests(
        nutritionSeed as unknown as Parameters<
          typeof __setNutritionSqliteCacheForTests
        >[0],
      );
      return;
    case "nutrition_prefs_v1":
      nutritionSeed.prefs = value;
      nutritionSeed.goalPeriods = (() => {
        const prefs = value as {
          dailyTargetKcal?: number | null;
          dailyTargetProtein_g?: number | null;
        };
        if (!(prefs.dailyTargetKcal || prefs.dailyTargetProtein_g)) return [];
        return [
          {
            id: "test-goal",
            effectiveFrom: "2000-01-01",
            kcal: prefs.dailyTargetKcal ?? null,
            proteinG: prefs.dailyTargetProtein_g ?? null,
            fatG: null,
            carbsG: null,
            waterMl: null,
            origin: "manual",
            createdAt: "2000-01-01T00:00:00.000Z",
            deletedAt: null,
          },
        ];
      })();
      __setNutritionSqliteCacheForTests(
        nutritionSeed as unknown as Parameters<
          typeof __setNutritionSqliteCacheForTests
        >[0],
      );
      return;
    default:
      localStorage.setItem(key, JSON.stringify(value));
  }
}

function clearAll() {
  localStorage.clear();
  nutritionSeed = {};
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  clearFizrukSqliteCache();
  clearNutritionSqliteCache();
}

// Fixed fake-clock anchor built from *local* calendar components.
//
// `recommendationEngine` reads the host-local wall clock directly
// (`new Date().getHours()` / `getDay()`, and `localDateKey()` via local
// Y/M/D), so every time-gated rule — 21:00 streak-at-risk, 13:00
// no-meals-today, the Monday 07:00–12:00 weekly digest — depends on the
// host timezone. CI runs in `Europe/Kyiv` (the repo's domain timezone, see
// docs/engineering/architecture/domain-invariants.md), where a UTC `…Z`
// literal lands +2/+3 h off and trips these gate boundaries (e.g. 22:00Z →
// 01:00 Kyiv, 09:00Z → 12:00 Kyiv). Anchoring from local components keeps
// the engine's local-time math identical in any host TZ — a UTC dev box and
// a Kyiv CI runner both read the intended wall-clock hour. `month` is
// 1-indexed for readability (April = 4).
function localClock(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

// ---------------------------------------------------------------------------
// generateRecommendations – structural guarantees
// ---------------------------------------------------------------------------

describe("generateRecommendations", () => {
  beforeEach(clearAll);
  afterEach(() => {
    clearAll();
    vi.useRealTimers();
  });

  // -----------------------------------------------------------------------
  // Basic contract
  // -----------------------------------------------------------------------

  it("повертає масив навіть при порожньому localStorage", () => {
    const result = generateRecommendations();
    expect(Array.isArray(result)).toBe(true);
  });

  it("кожна рекомендація має обовʼязкові поля", () => {
    const result = generateRecommendations();
    for (const r of result) {
      expect(r).toHaveProperty("id");
      expect(r).toHaveProperty("module");
      expect(r).toHaveProperty("icon");
      expect(r).toHaveProperty("title");
      expect(r).toHaveProperty("body");
      expect(r).toHaveProperty("priority");
    }
  });

  it("не дублює id рекомендацій", () => {
    const result = generateRecommendations();
    const ids = result.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("повертає рекомендації відсортовані за спаданням priority", () => {
    // Seed data for multiple modules to get several recs
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    setLS("finyk_tx_cache", {
      txs: [{ id: "tx1", amount: -100000, time: ts, description: "Продукти" }],
    });
    setLS("finyk_tx_cats", { tx1: "food" });
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: "food", limit: 500 },
    ]);

    const recs = generateRecommendations();
    for (let i = 1; i < recs.length; i++) {
      expect(recs[i - 1]!.priority).toBeGreaterThanOrEqual(recs[i]!.priority);
    }
  });

  it("дедуплікує id — перша зустріч лишається", () => {
    // This tests the deduplication filter in generateRecommendations
    const result = generateRecommendations();
    const ids = result.map((r) => r.id);
    expect(ids.length).toBe(new Set(ids).size);
  });

  // -----------------------------------------------------------------------
  // Finance (Finyk) — budget over/warn
  // -----------------------------------------------------------------------

  it("виявляє перевищення бюджету", () => {
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    setLS("finyk_tx_cache", {
      txs: [{ id: "tx1", amount: -100000, time: ts, description: "Продукти" }],
    });
    setLS("finyk_tx_cats", { tx1: "food" });
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: "food", limit: 500 },
    ]);

    const recs = generateRecommendations();
    const budgetRec = recs.find((r) => r.id === "budget_over_food");
    expect(budgetRec).toBeDefined();
    expect(budgetRec!.module).toBe("finyk");
    expect(budgetRec!.priority).toBeGreaterThanOrEqual(80);
    expect(budgetRec!.severity).toBe("danger");
  });

  it("показує попередження якщо бюджет майже вичерпано (90%+)", () => {
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    setLS("finyk_tx_cache", {
      txs: [{ id: "tx2", amount: -95000, time: ts, description: "Кафе" }],
    });
    setLS("finyk_tx_cats", { tx2: "cafe" });
    setLS("finyk_budgets", [
      { id: "b2", type: "limit", categoryId: "cafe", limit: 1000 },
    ]);

    const recs = generateRecommendations();
    const warnRec = recs.find(
      (r) => r.id === "budget_warn_cafe" || r.id === "budget_over_cafe",
    );
    expect(warnRec).toBeDefined();
    expect(warnRec!.severity).toBe("warning");
  });

  it("враховує txSplits при обчисленні бюджетних витрат", () => {
    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    setLS("finyk_tx_cache", {
      txs: [{ id: "tx_s", amount: -20000, time: ts, description: "Магазин" }],
    });
    setLS("finyk_tx_cats", { tx_s: "food" });
    setLS("finyk_tx_splits", {
      tx_s: [
        { categoryId: "smoking", amount: 120 },
        { categoryId: "food", amount: 80 },
      ],
    });
    setLS("finyk_budgets", [
      { id: "b_s", type: "limit", categoryId: "smoking", limit: 100 },
    ]);

    const recs = generateRecommendations();
    const overRec = recs.find((r) => r.id === "budget_over_smoking");
    expect(overRec).toBeDefined();
    expect(overRec!.title).toContain("перевищено");
    expect(overRec!.severity).toBe("danger");
  });

  it("не генерує бюджетні рекомендації коли ліміт = 0 або відсутній categoryId", () => {
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: null, limit: 100 },
      { id: "b2", type: "limit", categoryId: "food", limit: 0 },
    ]);
    setLS("finyk_tx_cache", {
      txs: [
        {
          id: "tx1",
          amount: -50000,
          time: Math.floor(Date.now() / 1000),
          description: "Їжа",
        },
      ],
    });
    setLS("finyk_tx_cats", { tx1: "food" });

    const recs = generateRecommendations();
    const budgetRecs = recs.filter(
      (r) => r.id.startsWith("budget_over_") || r.id.startsWith("budget_warn_"),
    );
    expect(budgetRecs).toHaveLength(0);
  });

  it("не генерує бюджетних рекомендацій якщо витрати менші за 90% ліміту", () => {
    const ts = Math.floor(Date.now() / 1000);
    setLS("finyk_tx_cache", {
      txs: [{ id: "tx1", amount: -10000, time: ts, description: "Кафе" }],
    });
    setLS("finyk_tx_cats", { tx1: "cafe" });
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: "cafe", limit: 5000 },
    ]);

    const recs = generateRecommendations();
    const budgetRecs = recs.filter(
      (r) => r.id.startsWith("budget_over_") || r.id.startsWith("budget_warn_"),
    );
    expect(budgetRecs).toHaveLength(0);
  });

  // -----------------------------------------------------------------------
  // Fizruk — workout recs
  // -----------------------------------------------------------------------

  it.each([
    ["активна програма", "strength_5x5", null, "fizruk_upcoming"],
    ["план на суботу", null, "2026-05-02", "fizruk_upcoming"],
    ["план за межами тижня", null, "2026-05-04", "fizruk_no_week_workout"],
  ] as const)(
    "четвер без занять цього тижня: %s",
    (_, activeProgramId, day, id) => {
      vi.useFakeTimers();
      vi.setSystemTime(localClock(2026, 4, 30, 9));
      const endedAt = localClock(2026, 4, 26, 9).toISOString();
      __setFizrukSqliteCacheForTests({
        workouts: [
          {
            id: "sun",
            startedAt: endedAt,
            endedAt,
            items: [],
            groups: [],
            warmup: null,
            cooldown: null,
            note: "",
          },
        ],
        programs: { activeProgramId },
        monthlyPlan: {
          days: day ? { [day]: { templateId: "legs" } } : {},
          reminderEnabled: false,
          reminderHour: 9,
          reminderMinute: 0,
        },
        workoutTemplates: [
          {
            id: "legs",
            name: "Ноги",
            exerciseIds: [],
            groups: [],
            updatedAt: endedAt,
          },
        ],
      });
      const rows = generateRecommendations().filter(
        (r) => r.module === "fizruk",
      );
      expect(rows.map((r) => r.id)).toEqual([id]);
      if (id === "fizruk_upcoming") {
        expect(rows[0]?.destination?.path).toBe(
          activeProgramId
            ? "/fizruk/programs"
            : "/routine?routineDay=2026-05-02",
        );
        expect(rows[0]?.body).toContain(activeProgramId ? "5×5" : "Ноги");
        if (!activeProgramId) {
          localStorage.setItem(
            "hub_onboarding_vibes_v1",
            JSON.stringify(["fizruk"]),
          );
          const fallback = generateRecommendations().find((r) => r.id === id);
          expect(fallback?.destination).toEqual({
            path: "/fizruk/templates",
            label: "Переглянути шаблони",
          });
          expect(fallback?.body).toContain("Ноги");
        }
        expect(rows[0]?.pwaAction).toBeUndefined();
        expect(rows[0]?.pauseSince).toBeUndefined();
      }
    },
  );

  it("після паузи не видає пройдену програму за майбутнє заняття", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2027, 4, 12, 9));
    const programId = "strength_5x5";
    const start = "2027-01-04T08:00:00.000Z";
    // 12 тижнів по три повноцінні заняття. До повторного старту id лишається активним.
    const workouts = Array.from({ length: 36 }, (_, index): Workout => {
      const at =
        Date.parse(start) +
        (Math.floor(index / 3) * 7 + (index % 3) * 2) * 86_400_000;
      return {
        id: String(index),
        startedAt: new Date(at).toISOString(),
        endedAt: new Date(at + 2_400_000).toISOString(),
        programRef: { programId, slot: index % 3 },
        items: [
          {
            id: "squat",
            exerciseId: "squat_barbell",
            nameUk: "Присідання",
            type: "strength",
            primaryGroup: "legs",
            musclesPrimary: [],
            musclesSecondary: [],
            sets: Array.from({ length: 3 }, () => ({
              weightKg: 60,
              reps: 5,
              done: true,
            })),
          },
        ],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      };
    });
    const reminder = (startedAt: string) => {
      __setFizrukSqliteCacheForTests({
        workouts,
        programs: {
          activeProgramId: programId,
          run: { programId, startedAt, lighterWeeks: {} },
        },
      });
      return generateRecommendations()
        .filter((r) => r.module === "fizruk")
        .map((r) => r.id);
    };
    expect(reminder(start)).toEqual(["fizruk_long_break"]);
    expect(reminder("2027-04-11T10:00:00.000Z")).toEqual(["fizruk_upcoming"]);
  });

  it("після паузи повертає план на сьогодні без дубля чи старту вільної сесії", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 29, 9));
    const endedAt = localClock(2026, 3, 21, 9).toISOString();
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "old",
          startedAt: endedAt,
          endedAt,
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
      monthlyPlan: {
        days: { "2026-04-29": { templateId: "legs" } },
        reminderEnabled: false,
        reminderHour: 9,
        reminderMinute: 0,
      },
      workoutTemplates: [
        {
          id: "legs",
          name: "Ноги",
          exerciseIds: [],
          groups: [],
          updatedAt: endedAt,
        },
      ],
    });
    const rows = generateRecommendations().filter((r) => r.module === "fizruk");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toContain("Ноги");
    expect(rows[0]?.pwaAction).toBeUndefined();
    expect(rows[0]?.pauseSince).toBeUndefined();
  });

  it("генерує рекомендацію про тренування якщо більше 5 днів без тренувань", () => {
    const oldDate = new Date();
    oldDate.setDate(oldDate.getDate() - 10);
    setLS("fizruk_workouts_v1", {
      schemaVersion: 1,
      workouts: [
        {
          id: "w1",
          startedAt: oldDate.toISOString(),
          endedAt: new Date(oldDate.getTime() + 3600000).toISOString(),
          items: [],
        },
      ],
    });

    const recs = generateRecommendations();
    const fitnessRec = recs.find((r) => r.id === "fizruk_long_break");
    expect(fitnessRec).toBeDefined();
    expect(fitnessRec!.module).toBe("fizruk");
    expect(fitnessRec!.priority).toBe(85);
    expect(fitnessRec!.title).toContain("Останнє тренування");
    expect(fitnessRec!.pauseSince).toBe(oldDate.getTime() + 3600000);
    expect(fitnessRec?.destination?.path).toBe("/fizruk/workout/w1");
  });

  // Regression (browser QA 2026-08-23): «Що зараз важливо» показувало 15 днів
  // там, де блок інсайтів показував 16 — рушій ділив години на 24 і округляв,
  // тож вечірнє тренування «зʼїдало» цілий календарний день. Обидві поверхні
  // тепер міряють `wholeDaysSince` від `endedAt`.
  it("рахує паузу календарними днями, а не 24-годинними інтервалами", () => {
    vi.useFakeTimers();
    // Ранок 2026-04-27, останнє тренування завершилось увечері 2026-04-11:
    // 16 календарних днів, але лише ~15.5 доби реального часу.
    vi.setSystemTime(localClock(2026, 4, 27, 9));

    const started = localClock(2026, 4, 11, 21);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: started.toISOString(),
        endedAt: new Date(started.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_long_break",
    );
    expect(rec).toBeDefined();
    expect(rec!.body).toContain("11 кві");
    expect(rec!.pauseSince).toBe(started.getTime() + 3600000);
  });

  it("показує дату початку нічного тренування з журналу, а паузу відлічує від завершення", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 9));
    const start = localClock(2026, 4, 11, 23);
    const end = localClock(2026, 4, 12, 1);
    setLS("fizruk_workouts_v1", [
      {
        id: "night",
        startedAt: start.toISOString(),
        endedAt: end.toISOString(),
        items: [],
      },
      {
        id: "older",
        startedAt: localClock(2026, 4, 8, 10).toISOString(),
        endedAt: localClock(2026, 4, 8, 11).toISOString(),
        items: [],
      },
    ]);
    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_long_break",
    );
    expect(rec?.body).toContain("11 кві");
    expect(rec?.pauseSince).toBe(end.getTime());
    expect(rec?.destination?.path).toBe("/fizruk/workout/night");
  });

  it("не показує fizruk_long_break якщо тренувались менше 5 днів тому", () => {
    const recent = new Date();
    recent.setDate(recent.getDate() - 2);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_long_break")).toBeUndefined();
  });

  it("визначає мʼязові групи за назвою вправи (regex) і згортає їх в ОДНУ картку", () => {
    // Свіже тренування (2 дні тому) тримає `fizruk_long_break` мовчазним,
    // тож мʼязовий баланс має право говорити; груди й ноги стали
    // несвіжими 12 днів тому.
    const old = new Date();
    old.setDate(old.getDate() - 12);
    const recent = new Date();
    recent.setDate(recent.getDate() - 2);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Жим лежачи" }, { nameUk: "Присідання зі штангою" }],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Підйом на біцепс" }],
      },
    ]);

    const recs = generateRecommendations();
    const muscleRecs = recs.filter((r) => r.id.startsWith("fizruk_muscle"));
    expect(muscleRecs).toHaveLength(1);
    const rec = muscleRecs[0]!;
    expect(rec.id).toBe("fizruk_muscle_balance");
    expect(rec.title).toContain("2 групи мʼязів");
    expect(rec.body).toContain("Груди");
    expect(rec.body).toContain("Квадрицепс");
  });

  it("одна несвіжа група → картка називає саме її", () => {
    const old = new Date();
    old.setDate(old.getDate() - 12);
    const recent = new Date();
    recent.setDate(recent.getDate() - 2);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Жим лежачи" }],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Підйом на біцепс" }],
      },
    ]);

    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_muscle_balance",
    );
    expect(rec).toBeDefined();
    expect(rec!.title).toBe("Груди · 12 днів без записів");
    expect(rec?.muscleTargets).toEqual([
      { muscle: "chest", label: "Груди", days: 12 },
    ]);
    expect(rec?.pwaAction).toBeUndefined();
  });

  it("визначає мʼязи через muscleGroups поле вправи", () => {
    const old = new Date();
    old.setDate(old.getDate() - 10);
    const recent = new Date();
    recent.setDate(recent.getDate() - 1);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [
          {
            nameUk: "Custom Ex",
            musclesPrimary: ["glutes"],
            musclesSecondary: ["hamstrings"],
          },
        ],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Підйом на біцепс" }],
      },
    ]);

    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_muscle_balance",
    );
    expect(rec).toBeDefined();
    expect(rec!.body).toContain("Сідниці");
    expect(rec!.body).toContain("Задня поверхня стегна");
  });

  it("розтяжка не рахується тренуванням мʼяза", () => {
    const old = new Date();
    old.setDate(old.getDate() - 10);
    const recent = new Date();
    recent.setDate(recent.getDate() - 1);
    const done = (at: Date) => new Date(at.getTime() + 3600000).toISOString();
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: done(old),
        items: [{ nameUk: "Custom Ex", musclesPrimary: ["hamstrings"] }],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: done(recent),
        items: [
          {
            nameUk: "Розтяжка",
            primaryGroup: "mobility",
            musclesPrimary: ["hamstrings"],
          },
        ],
      },
    ]);

    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_muscle_balance",
    );
    expect(rec?.title).toBe("Задня поверхня стегна · 10 днів без записів");
  });

  it("жодної англійської назви мʼяза в тексті картки — навіть для дрібної анатомії з каталогу", () => {
    // Регресія 2026-08-18: `musclesPrimary` каталогу несе доменні id
    // (`rhomboids`, `erector_spinae`, `rectus_abdominis`), а рушій мав
    // власну табличку на 10 рядків. Усе поза нею витікало в UI сирим
    // англійським id — по картці на кожен мʼяз.
    const old = new Date();
    old.setDate(old.getDate() - 10);
    const recent = new Date();
    recent.setDate(recent.getDate() - 1);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [
          {
            nameUk: "Тяга в нахилі",
            musclesPrimary: ["rhomboids", "upper_back", "erector_spinae"],
            musclesSecondary: ["rectus_abdominis", "obliques"],
          },
        ],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Підйом на біцепс" }],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.filter((r) => r.id.startsWith("fizruk_muscle"))).toHaveLength(
      1,
    );
    const text = recs
      .filter((r) => r.module === "fizruk")
      .map((r) => `${r.title} ${r.body ?? ""}`)
      .join(" ");
    expect(text).not.toMatch(/[a-z]+_[a-z]+/);
    expect(text).not.toContain("rhomboids");
    // `rhomboids` + `upper_back` — одна атласна група, тож і один пункт.
    expect(text).toContain("Верх спини");
  });

  it("під час довгої паузи мовчить про мʼязи — це вже сказала картка про паузу", () => {
    // Скріншот 2026-08-18: 10 днів без залу → «10 днів без тренування»
    // ПЛЮС по картці на кожну з 18 груп. Другий блок нічого не додає.
    const old = new Date();
    old.setDate(old.getDate() - 10);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [
          {
            nameUk: "Тяга в нахилі",
            musclesPrimary: ["rhomboids", "upper_back"],
            musclesSecondary: ["biceps"],
          },
        ],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_long_break")).toBeDefined();
    expect(recs.filter((r) => r.id.startsWith("fizruk_muscle"))).toHaveLength(
      0,
    );
  });

  it("група, забута довше за вікно спостереження, не тримає картку вічно", () => {
    const ancient = new Date();
    ancient.setDate(ancient.getDate() - 120);
    const recent = new Date();
    recent.setDate(recent.getDate() - 1);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: ancient.toISOString(),
        endedAt: new Date(ancient.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Жим лежачи" }],
      },
      {
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Підйом на біцепс" }],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_muscle_balance")).toBeUndefined();
  });

  it("не генерує мʼязові рекомендації для нещодавно тренованих мʼязів", () => {
    const recent = new Date();
    recent.setDate(recent.getDate() - 3);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Жим лежачи" }],
      },
    ]);

    const recs = generateRecommendations();
    // 3 days < STALE_DAYS(8) → no muscle stale rec
    expect(recs.find((r) => r.id === "fizruk_muscle_balance")).toBeUndefined();
  });

  it("за тривалої паузи не дублює нагадування підсумком тижня", () => {
    // Force a Wednesday or later date
    vi.useFakeTimers();
    // Wednesday 2026-04-29 15:00 UTC
    vi.setSystemTime(new Date("2026-04-29T15:00:00Z"));

    const old = new Date("2026-04-18T10:00:00Z"); // > 5 days ago
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_no_week_workout")).toBeUndefined();
    expect(recs.find((r) => r.id === "fizruk_long_break")).toBeDefined();
  });

  it("НЕ генерує fizruk_no_week_workout на початку тижня (пн/вт)", () => {
    vi.useFakeTimers();
    // Monday 2026-04-27 10:00 host-local
    vi.setSystemTime(localClock(2026, 4, 27, 10));

    const old = new Date("2026-04-18T10:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_no_week_workout")).toBeUndefined();
  });

  it("не генерує fizruk рекомендацій при порожніх тренуваннях", () => {
    setLS("fizruk_workouts_v1", []);
    const recs = generateRecommendations();
    const fizrukRecs = recs.filter((r) => r.module === "fizruk");
    expect(fizrukRecs).toHaveLength(0);
  });

  it("ігнорує незавершені тренування (без endedAt)", () => {
    const old = new Date();
    old.setDate(old.getDate() - 10);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        // no endedAt
        items: [{ nameUk: "Присідання" }],
      },
    ]);

    const recs = generateRecommendations();
    const fizrukRecs = recs.filter((r) => r.module === "fizruk");
    expect(fizrukRecs).toHaveLength(0);
  });

  it("parseFizrukWorkouts обробляє формат масиву напряму", () => {
    const old = new Date();
    old.setDate(old.getDate() - 10);
    // Direct array (not wrapped in { workouts: [...] })
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: old.toISOString(),
        endedAt: new Date(old.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_long_break")).toBeDefined();
  });

  it("parseFizrukWorkouts обробляє обгорнутий формат { workouts: […] }", () => {
    const old = new Date();
    old.setDate(old.getDate() - 10);
    setLS("fizruk_workouts_v1", {
      workouts: [
        {
          id: "w1",
          startedAt: old.toISOString(),
          endedAt: new Date(old.getTime() + 3600000).toISOString(),
          items: [],
        },
      ],
    });

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "fizruk_long_break")).toBeDefined();
  });

  it("parseFizrukWorkouts повертає [] при невалідному JSON", () => {
    localStorage.setItem("fizruk_workouts_v1", "not-json{");
    const recs = generateRecommendations();
    const fizrukRecs = recs.filter((r) => r.module === "fizruk");
    expect(fizrukRecs).toHaveLength(0);
  });

  // -----------------------------------------------------------------------
  // Routine — habits & streaks
  // -----------------------------------------------------------------------

  it("не генерує routine рекомендацій при порожньому стані", () => {
    const recs = generateRecommendations();
    const routineRecs = recs.filter((r) => r.module === "routine");
    expect(routineRecs).toHaveLength(0);
  });

  it("не генерує routine рекомендацій якщо немає звичок", () => {
    setLS("hub_routine_v1", { habits: [], completions: {} });
    const recs = generateRecommendations();
    const routineRecs = recs.filter((r) => r.module === "routine");
    expect(routineRecs).toHaveLength(0);
  });

  it("не рахує архівовані звички", () => {
    setLS("hub_routine_v1", {
      habits: [{ id: "h1", archived: true }],
      completions: {},
    });
    const recs = generateRecommendations();
    const routineRecs = recs.filter((r) => r.module === "routine");
    expect(routineRecs).toHaveLength(0);
  });

  it("генерує streak milestone рекомендацію для 7-денної серії", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T12:00:00Z"));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    // 7 days streak: yesterday through 7 days ago (all complete)
    completions["h1"] = [];
    for (let i = 1; i <= 7; i++) {
      const d = new Date("2026-04-27T12:00:00Z");
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    const streakRec = recs.find((r) => r.id === "routine_streak_7");
    expect(streakRec).toBeDefined();
    expect(streakRec!.title).toContain("7 днів поспіль");
    expect(streakRec!.priority).toBe(80);
  });

  it("генерує milestone для 3-денної серії", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T12:00:00Z"));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    for (let i = 1; i <= 3; i++) {
      const d = new Date("2026-04-27T12:00:00Z");
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "routine_streak_3")).toBeDefined();
  });

  it("НЕ генерує milestone якщо серія не на спеціальному значенні (напр. 5)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T12:00:00Z"));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    for (let i = 1; i <= 5; i++) {
      const d = new Date("2026-04-27T12:00:00Z");
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    // 5 is not in MILESTONE_STREAKS [3,7,14,30,60,100]
    expect(recs.find((r) => r.id === "routine_streak_5")).toBeUndefined();
  });

  it("генерує вечірнє нагадування про незавершені звички після 18:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T19:00:00Z"));

    const today = "2026-04-27";
    setLS("hub_routine_v1", {
      habits: [{ id: "h1" }, { id: "h2" }],
      completions: { h1: [today] },
    });

    const recs = generateRecommendations();
    const eveningRec = recs.find((r) => r.id === "routine_evening_reminder");
    expect(eveningRec).toBeDefined();
    expect(eveningRec!.title).toContain("ще не виконано: 1 звичка");
    expect(eveningRec!.priority).toBe(65);
  });

  it("НЕ генерує вечірнє нагадування до 18:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T14:00:00Z"));

    const today = "2026-04-27";
    setLS("hub_routine_v1", {
      habits: [{ id: "h1" }, { id: "h2" }],
      completions: { h1: [today] },
    });

    const recs = generateRecommendations();
    expect(
      recs.find((r) => r.id === "routine_evening_reminder"),
    ).toBeUndefined();
  });

  it("генерує streak_at_risk після 21:00 при серії 7+ і незавершених звичках", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 22));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    // 7-day streak — today NOT completed → streak at risk
    for (let i = 1; i <= 7; i++) {
      const d = localClock(2026, 4, 27, 22);
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    const atRisk = recs.find((r) => r.id === "routine_streak_at_risk");
    expect(atRisk).toBeDefined();
    expect(atRisk!.priority).toBe(95);
    expect(atRisk!.title).toContain("може перерватись");
  });

  it("routine_streak_at_risk використовує правильну форму множини для 1 звички", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 22));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    for (let i = 1; i <= 7; i++) {
      const d = localClock(2026, 4, 27, 22);
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    const atRisk = recs.find((r) => r.id === "routine_streak_at_risk");
    expect(atRisk).toBeDefined();
    // remaining === 1 → "звичка" (singular)
    expect(atRisk!.body).toContain("1 звичка");
  });

  it("routine_streak_at_risk використовує множину для >1 звичок", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 22));

    const habits = [{ id: "h1" }, { id: "h2" }, { id: "h3" }];
    const completions: Record<string, string[]> = {};
    for (const h of habits) {
      completions[h.id] = [];
      for (let i = 1; i <= 7; i++) {
        const d = localClock(2026, 4, 27, 22);
        d.setDate(d.getDate() - i);
        const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        completions[h.id]!.push(dk);
      }
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    const atRisk = recs.find((r) => r.id === "routine_streak_at_risk");
    expect(atRisk).toBeDefined();
    // remaining === 3 → "few" ("звички"), не бінарна англійська "звичок"
    expect(atRisk!.body).toContain("3 звички");
  });

  // Українська плюралізація — три форми (one/few/many), не бінарна «1 vs
  // N». 11 і 21 ловлять класичну помилку: 11 бере "many" ("звичок"), 21
  // повертається до "one" ("звичка").
  it.each([
    [1, "звичка"],
    [2, "звички"],
    [5, "звичок"],
    [11, "звичок"],
    [21, "звичка"],
  ])(
    "routine_evening_reminder uses the correct plural form for N=%i (%s)",
    (n, form) => {
      vi.useFakeTimers();
      vi.setSystemTime(localClock(2026, 4, 27, 19));

      const habits = Array.from({ length: n }, (_, i) => ({ id: `h${i}` }));
      setLS("hub_routine_v1", { habits, completions: {} });

      const recs = generateRecommendations();
      const eveningRec = recs.find((r) => r.id === "routine_evening_reminder");
      expect(eveningRec).toBeDefined();
      expect(eveningRec!.title).toBe(`Сьогодні ще не виконано: ${n} ${form}`);
    },
  );

  it.each([
    [1, "звичка"],
    [2, "звички"],
    [5, "звичок"],
    [11, "звичок"],
    [21, "звичка"],
  ])(
    "routine_streak_at_risk uses the correct plural form for N=%i (%s)",
    (n, form) => {
      vi.useFakeTimers();
      vi.setSystemTime(localClock(2026, 4, 27, 22));

      const habits = Array.from({ length: n }, (_, i) => ({ id: `h${i}` }));
      const completions: Record<string, string[]> = {};
      for (const h of habits) {
        completions[h.id] = [];
        for (let i = 1; i <= 7; i++) {
          const d = localClock(2026, 4, 27, 22);
          d.setDate(d.getDate() - i);
          const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          completions[h.id]!.push(dk);
        }
      }

      setLS("hub_routine_v1", { habits, completions });

      const recs = generateRecommendations();
      const atRisk = recs.find((r) => r.id === "routine_streak_at_risk");
      expect(atRisk).toBeDefined();
      expect(atRisk!.body).toContain(`${n} ${form}`);
    },
  );

  it("НЕ генерує streak_at_risk якщо серія < 7 днів", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 22));

    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    for (let i = 1; i <= 5; i++) {
      const d = localClock(2026, 4, 27, 22);
      d.setDate(d.getDate() - i);
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }

    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "routine_streak_at_risk")).toBeUndefined();
  });

  // -----------------------------------------------------------------------
  // Nutrition
  // -----------------------------------------------------------------------

  describe("nutrition_no_meals_today", () => {
    const reminder = () =>
      generateRecommendations().find(
        (r) => r.id === "nutrition_no_meals_today",
      );

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(localClock(2026, 4, 27, 21));
    });

    it("мовчить і наступного вечора без записів їжі та цілі", () => {
      expect(reminder()).toBeUndefined();
      vi.setSystemTime(localClock(2026, 4, 28, 21));
      expect(reminder()).toBeUndefined();
    });

    it("не плутає порожній день, воду та покупку в коморі з прийомом їжі", () => {
      __setNutritionSqliteCacheForTests({
        log: { "2026-04-26": { meals: [] } },
        waterLog: { "2026-04-27": 500 },
        pantries: [
          {
            id: "home",
            name: "Дім",
            text: "Молоко",
            items: [{ name: "Молоко", qty: 1, unit: "л", notes: null }],
          },
        ],
      });
      expect(reminder()).toBeUndefined();
    });

    it("від 13:00 враховує навіть давній прийом без калорій", () => {
      setLS("nutrition_log_v1", { "2025-04-26": { meals: [{ name: "Чай" }] } });
      vi.setSystemTime(localClock(2026, 4, 27, 12, 59));
      expect(reminder()).toBeUndefined();
      vi.setSystemTime(localClock(2026, 4, 27, 13));
      expect(reminder()).toMatchObject({
        module: "nutrition",
        destination: { path: "/nutrition/log?date=2026-04-27" },
      });
    });

    it.each([{ dailyTargetKcal: 2000 }, { dailyTargetProtein_g: 90 }])(
      "враховує власну ціль без записів їжі %o",
      (prefs) => {
        setLS("nutrition_prefs_v1", prefs);
        expect(reminder()).toBeDefined();
      },
    );

    it.each([
      [{ waterMl: 1500 }, false],
      [{ kcal: 1800, effectiveFrom: "2026-04-28" }, false],
      [{ kcal: 1800, origin: "backfill" as const }, false],
      [{ kcal: 1800, deletedAt: "2026-04-26T12:00:00Z" }, false],
      [{ fatG: 60, origin: "preset" as const }, true],
      [{ carbsG: 150, origin: "tdee" as const }, true],
    ])("вибір цілі %o, нагадування %s", (fields, expected) => {
      __setNutritionSqliteCacheForTests({
        goalPeriods: [
          {
            id: "goal",
            effectiveFrom: "2026-04-25",
            createdAt: "2026-04-25T12:00:00Z",
            origin: "manual",
            kcal: null,
            proteinG: null,
            fatG: null,
            carbsG: null,
            waterMl: null,
            ...fields,
          },
        ],
      });
      expect(Boolean(reminder())).toBe(expected);
    });

    it("не рахує завтрашній прийом як попередній", () => {
      setLS("nutrition_log_v1", { "2026-04-28": { meals: [{ name: "Чай" }] } });
      expect(reminder()).toBeUndefined();
    });

    it("після запису сьогодні мовчить навіть за наявності цілі", () => {
      setLS("nutrition_prefs_v1", { dailyTargetKcal: 2000 });
      setLS("nutrition_log_v1", { "2026-04-27": { meals: [{ name: "Чай" }] } });
      expect(reminder()).toBeUndefined();
    });
  });

  it("генерує nutrition_kcal_low якщо калорії < 50% після 18:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T19:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 400, protein_g: 30 } }],
      },
    });
    setLS("nutrition_prefs_v1", { dailyTargetKcal: 2000 });

    const recs = generateRecommendations();
    const kcalLow = recs.find((r) => r.id === "nutrition_kcal_low");
    expect(kcalLow).toBeDefined();
    expect(kcalLow!.title).toContain("400");
    expect(kcalLow!.title).toContain("2000");
    expect(kcalLow?.destination?.path).toBe("/nutrition/log?date=2026-04-27");
  });

  it("НЕ генерує nutrition_kcal_low до 18:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T14:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 400, protein_g: 30 } }],
      },
    });

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "nutrition_kcal_low")).toBeUndefined();
  });

  it("генерує nutrition_protein_low якщо білок < 60% після 16:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T17:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 1500, protein_g: 40 } }],
      },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
    });

    const recs = generateRecommendations();
    const proteinLow = recs.find((r) => r.id === "nutrition_protein_low");
    expect(proteinLow).toBeDefined();
    expect(proteinLow!.title).toContain("40 з 120");
    expect(proteinLow?.destination?.path).toBe(
      "/nutrition/log?date=2026-04-27",
    );
  });

  it("генерує nutrition_post_workout_protein після тренування з низьким білком", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T17:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 500, protein_g: 20 } }],
      },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
    });
    // Recent workout (1 hour ago)
    const recentWorkout = new Date("2026-04-27T16:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: recentWorkout.toISOString(),
        endedAt: new Date(recentWorkout.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    const postWorkout = recs.find(
      (r) => r.id === "nutrition_post_workout_protein",
    );
    expect(postWorkout).toBeDefined();
    expect(postWorkout!.priority).toBe(88);
    expect(postWorkout?.destination?.path).toBe(
      "/nutrition/log?date=2026-04-27",
    );
    expect(postWorkout!.title).toMatch(/ще 100\s+г білка/);
    expect(postWorkout!.body).not.toMatch(/хвилин/);
    // Одна підказка про білок, не дві.
    expect(recs.find((r) => r.id === "nutrition_protein_low")).toBeUndefined();
  });

  it("ціль білка на Головній враховує надбавку за тренування", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T17:00:00Z"));
    setLS("nutrition_log_v1", {
      "2026-04-27": { meals: [{ macros: { kcal: 500, protein_g: 20 } }] },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
      trainingDayProteinEnabled: true,
    });
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: "2026-04-27T15:00:00Z",
        endedAt: "2026-04-27T16:00:00Z",
        items: [],
      },
    ]);
    const rec = generateRecommendations().find(
      (r) => r.id === "nutrition_post_workout_protein",
    );
    // Ваги немає, тож надбавка 20 г: 140 - 20.
    expect(rec!.title).toMatch(/ще 120\s+г білка/);
  });

  it("НЕ генерує nutrition_post_workout_protein якщо тренування було давно", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T17:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 500, protein_g: 20 } }],
      },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
    });
    // Old workout (5 hours ago → > 2 threshold)
    const oldWorkout = new Date("2026-04-27T12:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: oldWorkout.toISOString(),
        endedAt: new Date(oldWorkout.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(
      recs.find((r) => r.id === "nutrition_post_workout_protein"),
    ).toBeUndefined();
  });

  it("мовчить про прогрес до цілі, поки ціль не задана", () => {
    // Раніше тут очікувався фолбек 2000 ккал / 120 г — і Hub заявляв «Лише
    // 400 ккал з 2000 ккал цілі» людині, яка жодної цілі не ставила, тимчасом
    // як екран «Їжа» просив ту ціль спершу встановити (browser QA 2026-08-05,
    // F-010). Вигадана ціль — це вигадана статистика: без неї сигнали, що
    // міряють відсоток виконання, не мають про що говорити.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T19:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 400, protein_g: 20 } }],
      },
    });
    // Ніяких prefs — цілі не існує.

    const recs = generateRecommendations();
    expect(recs.find((r) => r.id === "nutrition_kcal_low")).toBeUndefined();
    expect(recs.find((r) => r.id === "nutrition_protein_low")).toBeUndefined();
  });

  it("показує прогрес до цілі, щойно ціль задана", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T19:00:00Z"));

    const today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 400, protein_g: 20 } }],
      },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 1800,
      dailyTargetProtein_g: 100,
    });

    const recs = generateRecommendations();
    const kcalLow = recs.find((r) => r.id === "nutrition_kcal_low");
    expect(kcalLow).toBeDefined();
    expect(kcalLow!.title).toContain("1800");
  });

  it("обробляє порожні/null macros", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T19:00:00Z"));

    const _today = "2026-04-27";
    setLS("nutrition_log_v1", {
      [_today]: {
        meals: [{ macros: null }, { macros: {} }, {}],
      },
    });

    const recs = generateRecommendations();
    // Should handle gracefully; kcal = 0, might show kcal_low or no_meals
    expect(Array.isArray(recs)).toBe(true);
  });

  // -----------------------------------------------------------------------
  // Weekly digest
  // -----------------------------------------------------------------------

  it("генерує weekly_digest у понеділок 7-12 якщо є дані за минулий тиждень", () => {
    vi.useFakeTimers();
    // Monday 2026-04-27 09:00 host-local
    vi.setSystemTime(localClock(2026, 4, 27, 9));

    // Workout last week (Monday-Sunday: Apr 20-26)
    const lastWeek = new Date("2026-04-23T10:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: lastWeek.toISOString(),
        endedAt: new Date(lastWeek.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    const digest = recs.find((r) => r.id?.startsWith("weekly_digest_"));
    expect(digest).toBeDefined();
    expect(digest!.title).toBe("Підсумок минулого тижня");
    expect(digest!.priority).toBe(92);
    expect(digest!.body).toContain("1 трен.");
  });

  it("НЕ генерує weekly_digest у вівторок", () => {
    vi.useFakeTimers();
    // Tuesday 2026-04-28 09:00 UTC
    vi.setSystemTime(new Date("2026-04-28T09:00:00Z"));

    const lastWeek = new Date("2026-04-23T10:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: lastWeek.toISOString(),
        endedAt: new Date(lastWeek.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(
      recs.find((r) => r.id?.startsWith("weekly_digest_")),
    ).toBeUndefined();
  });

  it("НЕ генерує weekly_digest у понеділок після 12:00", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T14:00:00Z"));

    const lastWeek = new Date("2026-04-23T10:00:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: lastWeek.toISOString(),
        endedAt: new Date(lastWeek.getTime() + 3600000).toISOString(),
        items: [],
      },
    ]);

    const recs = generateRecommendations();
    expect(
      recs.find((r) => r.id?.startsWith("weekly_digest_")),
    ).toBeUndefined();
  });

  it("weekly_digest включає витрати та звички", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 9));

    // Mon prev = Apr 20, Sun prev = Apr 26 23:59:59
    const txTime = Math.floor(
      new Date("2026-04-22T12:00:00Z").getTime() / 1000,
    );
    setLS("finyk_tx_cache", {
      txs: [
        { id: "tx1", amount: -500000, time: txTime, description: "Покупки" },
      ],
    });
    setLS("finyk_tx_cats", { tx1: "shopping" });

    // Habits: 1 habit, completed all 7 days of last week
    const habits = [{ id: "h1" }];
    const completions: Record<string, string[]> = {};
    completions["h1"] = [];
    for (let i = 0; i < 7; i++) {
      const _d = new Date("2026-04-20T12:00:00Z");
      _d.setDate(_d.getDate() + i);
      const dk = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}-${String(_d.getDate()).padStart(2, "0")}`;
      completions["h1"].push(dk);
    }
    setLS("hub_routine_v1", { habits, completions });

    const recs = generateRecommendations();
    const digest = recs.find((r) => r.id?.startsWith("weekly_digest_"));
    expect(digest).toBeDefined();
    expect(digest!.body).toContain("₴"); // spending
    expect(digest!.body).toContain("звички"); // habits
  });

  /**
   * Сьомий конвеєр витрат приведено до канону (реєстр метрик, § Гейт).
   *
   * До цього блок фільтрував лише `finyk_hidden_txs` і внутрішні перекази,
   * тож явно виключена зі статистики транзакція протікала в число, яке
   * дайджест і Hub-Reports уже рахували правильно. Тест пінить саме різницю:
   * на тих самих даних нагадування має показати 500, а не 700.
   *
   * Перевіряє `excluded_stat`, а не готівку, свідомо: ручні витрати живуть у
   * SQLite-кеші, а не в LS, і мокати їх тут означало б тягнути в цей тест
   * половину dual-write шару. Готівку покриває parity-тест.
   */
  it("витрати минулого тижня поважають finyk_excluded_stat_txs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(localClock(2026, 4, 27, 9));

    const txTime = Math.floor(
      new Date("2026-04-22T12:00:00Z").getTime() / 1000,
    );
    setLS("finyk_tx_cache", {
      txs: [
        { id: "tx1", amount: -50000, time: txTime, description: "Покупки" },
        { id: "tx2", amount: -20000, time: txTime, description: "Виключена" },
      ],
    });
    setLS("finyk_excluded_stat_txs", ["tx2"]);
    setLS("hub_routine_v1", { habits: [{ id: "h1" }], completions: {} });

    const recs = generateRecommendations();
    const digest = recs.find((r) => r.id?.startsWith("weekly_digest_"));
    expect(digest).toBeDefined();
    expect(digest!.body).toContain("500");
    expect(digest!.body).not.toContain("700");
  });

  // -----------------------------------------------------------------------
  // Edge cases — corrupt/partial localStorage
  // -----------------------------------------------------------------------

  it("обробляє пошкоджений JSON у localStorage gracefully", () => {
    localStorage.setItem("finyk_tx_cache", "{{not json}}");
    localStorage.setItem("hub_routine_v1", "nope");
    localStorage.setItem("nutrition_log_v1", "broken");

    const recs = generateRecommendations();
    expect(Array.isArray(recs)).toBe(true);
  });

  it("обробляє порожній масив операцій", () => {
    setLS("finyk_tx_cache", { txs: [] });
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: "food", limit: 1000 },
    ]);

    const recs = generateRecommendations();
    const budgetRecs = recs.filter(
      (r) => r.id.startsWith("budget_over_") || r.id.startsWith("budget_warn_"),
    );
    expect(budgetRecs).toHaveLength(0);
  });

  it("обробляє finyk_tx_cache як масив напряму (не обгорнутий обʼєкт)", () => {
    const ts = Math.floor(Date.now() / 1000);
    // Direct array format
    setLS("finyk_tx_cache", [
      { id: "tx1", amount: -200000, time: ts, description: "Покупки" },
    ]);
    setLS("finyk_tx_cats", { tx1: "food" });
    setLS("finyk_budgets", [
      { id: "b1", type: "limit", categoryId: "food", limit: 1000 },
    ]);

    const recs = generateRecommendations();
    const budgetRec = recs.find((r) => r.id === "budget_over_food");
    expect(budgetRec).toBeDefined();
  });

  // -----------------------------------------------------------------------
  // Cross-module interaction
  // -----------------------------------------------------------------------

  it("крос-модульний: fizruk+nutrition → post_workout_protein", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-27T17:00:00Z"));

    const today = "2026-04-27";
    // Low protein
    setLS("nutrition_log_v1", {
      [today]: {
        meals: [{ macros: { kcal: 500, protein_g: 10 } }],
      },
    });
    setLS("nutrition_prefs_v1", {
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
    });

    // Recent workout 30 min ago
    const recentWorkout = new Date("2026-04-27T16:30:00Z");
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: recentWorkout.toISOString(),
        endedAt: new Date(recentWorkout.getTime() + 1800000).toISOString(),
        items: [{ nameUk: "Присідання зі штангою" }],
      },
    ]);

    const recs = generateRecommendations();
    const post = recs.find((r) => r.id === "nutrition_post_workout_protein");
    expect(post).toBeDefined();
    expect(post!.module).toBe("nutrition");
    expect(post!.priority).toBe(88);
  });

  // -----------------------------------------------------------------------
  // safeLS resilience
  // -----------------------------------------------------------------------

  it("safeLS повертає fallback при null localStorage", () => {
    // getItem returns null for missing keys
    const recs = generateRecommendations();
    expect(Array.isArray(recs)).toBe(true);
  });

  // -----------------------------------------------------------------------
  // Muscle label i18n
  // -----------------------------------------------------------------------

  it("мʼязові рекомендації використовують українські назви", () => {
    const oldW = new Date();
    oldW.setDate(oldW.getDate() - 12);
    const recent = new Date();
    recent.setDate(recent.getDate() - 1);
    setLS("fizruk_workouts_v1", [
      {
        id: "w1",
        startedAt: oldW.toISOString(),
        endedAt: new Date(oldW.getTime() + 3600000).toISOString(),
        items: [
          { nameUk: "Тяга верхнього блоку" },
          { nameUk: "Підйом на біцепс" },
          { nameUk: "Розгинання на триципс" },
          { nameUk: "Планка" },
          { nameUk: "Розведення гантелей на плечей" },
        ],
      },
      {
        // Свіже тренування тримає `fizruk_long_break` мовчазним — інакше
        // мʼязовий баланс навмисно не говорить (див. тест про паузу).
        id: "w2",
        startedAt: recent.toISOString(),
        endedAt: new Date(recent.getTime() + 3600000).toISOString(),
        items: [{ nameUk: "Присідання зі штангою" }],
      },
    ]);

    const rec = generateRecommendations().find(
      (r) => r.id === "fizruk_muscle_balance",
    );
    expect(rec).toBeDefined();
    const text = `${rec!.title} ${rec!.body ?? ""}`;
    expect(text).toMatch(/Верх спини|Біцепс|Трицепс|Прес|Передні дельти/);
  });
});
