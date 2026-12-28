import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./shared", () => ({
  readFizrukDailyLog: vi.fn(),
  readFizrukWorkouts: vi.fn(),
  readFizrukInjuries: vi.fn(() => []),
}));

import {
  readFizrukDailyLog,
  readFizrukInjuries,
  readFizrukWorkouts,
} from "./shared";
import { compareProgress, suggestWorkout, weightChart } from "./analytics";

const mockReadWorkouts = vi.mocked(readFizrukWorkouts);
const mockReadLog = vi.mocked(readFizrukDailyLog);

const RECENT = new Date(Date.now() - 1000 * 60 * 60).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  mockReadWorkouts.mockReturnValue([]);
  mockReadLog.mockReturnValue([]);
});

// ─── suggestWorkout ───────────────────────────────────────────────────────────

describe("suggestWorkout", () => {
  it("reports no history without a canned recommendation", () => {
    const result = suggestWorkout({ name: "suggest_workout", input: {} });
    expect(result).toContain("історії для поради немає");
  });

  it("активна травма потрапляє в пораду, навіть без історії", () => {
    vi.mocked(readFizrukInjuries).mockReturnValue([
      { id: "i1", site: "knee", startedAt: "", clearedAt: null, note: "" },
    ] as never);
    const result = suggestWorkout({
      name: "suggest_workout",
      input: {},
    }) as string;
    expect(result).toContain("Активні травми");
    expect(result).toContain("НЕ пропонуй");
  });

  it("знята травма не згадується", () => {
    vi.mocked(readFizrukInjuries).mockReturnValue([
      { id: "i1", site: "knee", startedAt: "", clearedAt: "x", note: "" },
    ] as never);
    const result = suggestWorkout({
      name: "suggest_workout",
      input: {},
    }) as string;
    expect(result).not.toContain("Активні травми");
  });

  it("includes focus when provided with no history", () => {
    const result = suggestWorkout({
      name: "suggest_workout",
      input: { focus: "спина" },
    }) as string;
    expect(result).toContain("спина");
  });

  it("returns muscle analysis when workouts exist", () => {
    mockReadWorkouts.mockReturnValue([
      {
        startedAt: RECENT,
        endedAt: RECENT,
        items: [
          {
            nameUk: "Присідання",
            musclesPrimary: ["ноги"],
            musclesSecondary: [],
            sets: [],
          },
        ],
      },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = suggestWorkout({
      name: "suggest_workout",
      input: {},
    }) as string;
    expect(result).toContain("Всього завершених: 1");
  });

  it("does not count a stretch as training the muscle", () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const leg = (primaryGroup: string) => ({
      nameUk: primaryGroup,
      primaryGroup,
      type: "strength",
      musclesPrimary: ["hamstrings"],
      musclesSecondary: [],
      sets: [{ weightKg: 60, reps: 8 }],
    });
    mockReadWorkouts.mockReturnValue([
      { startedAt: old, endedAt: old, items: [leg("hamstrings")] },
      { startedAt: RECENT, endedAt: RECENT, items: [leg("mobility")] },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = suggestWorkout({
      name: "suggest_workout",
      input: {},
    }) as string;
    expect(result).toMatch(/Відновились.*: .+ \(10д\)/);
  });

  function trained(daysAgo: number, muscle: string) {
    const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    return {
      startedAt: at,
      endedAt: at,
      items: [
        {
          nameUk: muscle,
          type: "strength",
          musclesPrimary: [muscle],
          musclesSecondary: [],
          sets: [{ weightKg: 60, reps: 8 }],
        },
      ],
    };
  }
  function suggestFor(...workouts: ReturnType<typeof trained>[]): string {
    mockReadWorkouts.mockReturnValue(workouts as never);
    return suggestWorkout({ name: "suggest_workout", input: {} }) as string;
  }

  it("мʼяз на третій день ще відновлюється, як і в модулі", () => {
    const result = suggestFor(trained(3, "biceps"), trained(6, "quadriceps"));
    expect(result).toMatch(
      /Відновились[^.]*\(6д\)\. Ще відновлюються[^.]*\(3д\)/,
    );
  });

  it("травмована група не потрапляє в жоден перелік", () => {
    vi.mocked(readFizrukInjuries).mockReturnValueOnce([
      { id: "i1", site: "chest", startedAt: "", clearedAt: null, note: "" },
    ] as never);
    const result = suggestFor(trained(7, "pectoralis_major"));
    expect(result).not.toContain("Відновились");
    expect(result).toContain("Активні травми");
  });

  it("після довгої перерви радить почати легше", () => {
    expect(suggestFor(trained(30, "biceps"))).toContain("Перерва 30д");
    expect(suggestFor(trained(10, "biceps"))).not.toContain("Перерва");
  });

  it("skips ongoing workouts (no endedAt)", () => {
    mockReadWorkouts.mockReturnValue([
      { startedAt: RECENT, endedAt: null, items: [] },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = suggestWorkout({ name: "suggest_workout", input: {} });
    expect(result).toContain("історії для поради немає");
  });
});

// ─── compareProgress ──────────────────────────────────────────────────────────

describe("compareProgress", () => {
  it("returns error when no completed workouts", () => {
    const result = compareProgress({ name: "compare_progress", input: {} });
    expect(result).toContain("Немає завершених");
  });

  it("returns progress report with volume and max weight", () => {
    const old = new Date(Date.now() - 20 * 86400000).toISOString();
    const recent = new Date(Date.now() - 5 * 86400000).toISOString();
    mockReadWorkouts.mockReturnValue([
      {
        startedAt: old,
        endedAt: old,
        items: [
          {
            nameUk: "Жим",
            musclesPrimary: ["груди"],
            musclesSecondary: [],
            sets: [{ weightKg: 80, reps: 5 }],
          },
        ],
      },
      {
        startedAt: recent,
        endedAt: recent,
        items: [
          {
            nameUk: "Жим",
            musclesPrimary: ["груди"],
            musclesSecondary: [],
            sets: [{ weightKg: 90, reps: 5 }],
          },
        ],
      },
    ] as unknown as ReturnType<typeof readFizrukWorkouts>);
    const result = compareProgress({
      name: "compare_progress",
      input: { period_days: 30 },
    }) as string;
    expect(result).toContain("Прогрес");
    expect(result).toContain("Обʼєм");
  });
});

// ─── weightChart ──────────────────────────────────────────────────────────────

describe("weightChart", () => {
  it("returns no-data message when no entries", () => {
    const result = weightChart({ name: "weight_chart", input: {} });
    expect(result).toContain("Немає записів ваги");
  });

  it("returns weight summary with first/last/min/max", () => {
    const recent = new Date(Date.now() - 3600 * 1000).toISOString();
    const recent2 = new Date(Date.now() - 7200 * 1000).toISOString();
    mockReadLog.mockReturnValue([
      { id: "d1", at: recent2, weightKg: 78 },
      { id: "d2", at: recent, weightKg: 77 },
    ] as unknown as ReturnType<typeof readFizrukDailyLog>);
    const result = weightChart({
      name: "weight_chart",
      input: { period_days: 30 },
    }) as string;
    expect(result).toContain("Вага за 30 днів");
    expect(result).toContain("Мін:");
    expect(result).toContain("Макс:");
  });
});
