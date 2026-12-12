import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceDayKey } from "@sergeant/shared";

vi.mock("../../hubChatUtils", () => ({ ls: vi.fn() }));
vi.mock("../../../../modules/finyk/lib/lsStats", () => ({
  readFinykStatsContext: vi.fn(() => ({
    txs: [],
    excludedTxIds: new Set<string>(),
    txSplits: {},
  })),
}));
vi.mock("../../../../modules/routine/lib/routineStorage", () => ({
  loadRoutineState: vi.fn(),
}));
vi.mock("../../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadNutritionLog: vi.fn(),
}));
vi.mock("../fizrukActions/shared", () => ({
  readFizrukWorkouts: vi.fn(),
}));

import { ls } from "../../hubChatUtils";
import { loadRoutineState } from "../../../../modules/routine/lib/routineStorage";
import { loadNutritionLog } from "../../../../modules/nutrition/lib/nutritionStorage";
import { readFizrukWorkouts } from "../fizrukActions/shared";
import { morningBriefing, weeklySummary } from "./briefingHandlers";

const mockLs = vi.mocked(ls) as ReturnType<typeof vi.fn>;
const mockRoutine = vi.mocked(loadRoutineState);
const mockNutrition = vi.mocked(loadNutritionLog);
const mockWorkouts = vi.mocked(readFizrukWorkouts);

beforeEach(() => {
  vi.clearAllMocks();
  // Freeze to a fixed Kyiv midday so day-key assertions are deterministic
  // regardless of the wall-clock hour the suite runs at (no UTC/Kyiv
  // boundary flake — see domain invariant: day boundaries are Europe/Kyiv).
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 15, 9, 0, 0)); // 09:00 за годинником пристрою
  mockLs.mockReturnValue(null);
  mockRoutine.mockReturnValue({
    habits: [],
    completions: {},
  } as unknown as ReturnType<typeof loadRoutineState>);
  mockNutrition.mockReturnValue({} as ReturnType<typeof loadNutritionLog>);
  mockWorkouts.mockReturnValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

// ─── morningBriefing ──────────────────────────────────────────────────────────

describe("morningBriefing", () => {
  it("greeting follows the device hour", () => {
    expect(morningBriefing()).toContain("Доброго ранку.");
    vi.setSystemTime(new Date(2026, 5, 15, 14, 0, 0));
    expect(morningBriefing()).toContain("Добрий день.");
    vi.setSystemTime(new Date(2026, 5, 15, 20, 0, 0));
    expect(morningBriefing()).toContain("Добрий вечір.");
    vi.setSystemTime(new Date(2026, 5, 15, 2, 0, 0));
    expect(morningBriefing()).toContain("Доброї ночі.");
  });

  it("counts only habits scheduled today (weekly habit off-day is skipped)", () => {
    // 2026-06-15 це понеділок (ISO 0); звичка «лише субота» сьогодні не планується.
    mockRoutine.mockReturnValue({
      habits: [
        { id: "h1", name: "Щодня", archived: false, recurrence: "daily" },
        {
          id: "h2",
          name: "Субота",
          archived: false,
          recurrence: "weekly",
          weekdays: [5],
        },
      ],
      completions: {},
    } as unknown as ReturnType<typeof loadRoutineState>);
    expect(morningBriefing()).toContain("Звички: 0/1 виконано");
  });

  it("matches planned workout by device day, not UTC prefix", () => {
    // 00:30 за пристроєм: UTC-префікс startedAt міг би бути вчорашнім.
    vi.setSystemTime(new Date(2026, 5, 15, 0, 30, 0));
    mockWorkouts.mockReturnValue([
      {
        startedAt: new Date(2026, 5, 15, 7, 0, 0).toISOString(),
        endedAt: null,
        planned: true,
        items: [],
      },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    expect(morningBriefing()).toContain("Заплановано тренувань: 1");
  });

  it("shows habit completion when habits exist", () => {
    mockRoutine.mockReturnValue({
      habits: [{ id: "h1", name: "Медитація", archived: false }],
      completions: {},
    } as unknown as ReturnType<typeof loadRoutineState>);
    const result = morningBriefing();
    expect(result).toContain("Звички: 0/1");
  });

  it("shows completed habits for today", () => {
    const todayKey = deviceDayKey();
    mockRoutine.mockReturnValue({
      habits: [{ id: "h1", name: "Медитація", archived: false }],
      completions: { h1: [todayKey] },
    } as unknown as ReturnType<typeof loadRoutineState>);
    const result = morningBriefing();
    expect(result).toContain("Звички: 1/1");
  });

  it("skips habits section when no habits", () => {
    const result = morningBriefing();
    expect(result).not.toContain("Звички:");
  });

  it("shows calories when today has meals", () => {
    const todayKey = deviceDayKey();
    mockNutrition.mockReturnValue({
      [todayKey]: { meals: [{ macros: { kcal: 500 } }] },
    } as unknown as ReturnType<typeof loadNutritionLog>);
    const result = morningBriefing();
    expect(result).toContain("500 ккал");
  });
});

// ─── weeklySummary ────────────────────────────────────────────────────────────

describe("weeklySummary", () => {
  it("includes header", () => {
    const result = weeklySummary();
    expect(result).toContain("Тижневий підсумок");
  });

  it("shows workout count for the week", () => {
    const recent = new Date(Date.now() - 2 * 86400000).toISOString();
    mockWorkouts.mockReturnValue([
      { startedAt: recent, endedAt: recent, items: [] },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = weeklySummary();
    expect(result).toContain("Тренувань: 1");
  });

  it("habit percentage uses scheduled days as denominator", () => {
    mockRoutine.mockReturnValue({
      habits: [
        {
          id: "h1",
          name: "Пн",
          archived: false,
          recurrence: "weekly",
          weekdays: [0],
          startDate: "2026-01-01",
        },
      ],
      completions: { h1: [deviceDayKey()] },
    } as unknown as ReturnType<typeof loadRoutineState>);
    // Понеділок 15.06 + попередній 08.06 не входить у 7 днів (08.06 — 7 днів тому, вікно 09..15).
    const result = weeklySummary();
    expect(result).toContain("Звички: 100% (1/1)");
  });

  it("excludes ongoing workouts from weekly count", () => {
    const recent = new Date(Date.now() - 2 * 86400000).toISOString();
    mockWorkouts.mockReturnValue([
      { startedAt: recent, endedAt: null, items: [] },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = weeklySummary();
    expect(result).toContain("Тренувань: 0");
  });
});
