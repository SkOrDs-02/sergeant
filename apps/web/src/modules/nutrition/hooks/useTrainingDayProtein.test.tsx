/** @vitest-environment jsdom */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultNutritionPrefs,
  deviceDayKey,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

const fizruk = vi.hoisted(() => ({
  workouts: [] as unknown[],
  measurements: [] as unknown[],
  dailyLog: [] as unknown[],
  programs: null as unknown,
  monthlyPlan: null as unknown,
}));

vi.mock("../../../core/profile/useBiometrics", () => ({
  useBiometrics: () => ({
    biometrics: { weightKg: null },
    saveBiometrics: vi.fn(),
  }),
}));
vi.mock("../../fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: () => ({
    workouts: fizruk.workouts,
    measurements: fizruk.measurements,
    dailyLog: fizruk.dailyLog,
    programs: fizruk.programs,
    monthlyPlan: fizruk.monthlyPlan,
  }),
}));
vi.mock("../../fizruk/lib/sqliteReadGate", () => ({
  useFizrukSqliteReadTick: () => 0,
}));
vi.mock("@shared/hooks/useDeviceDayKey", () => ({
  useDeviceDayKey: () => deviceDayKey(),
}));

import { BUILTIN_PROGRAMS, weekdayIndex } from "@sergeant/fizruk-domain";
import { useTrainingDayProtein } from "./useTrainingDayProtein";

function prefs(enabled: boolean): NutritionPrefs {
  return { ...defaultNutritionPrefs(), trainingDayProteinEnabled: enabled };
}
function todayAt(hour: number): string {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

describe("useTrainingDayProtein", () => {
  beforeEach(() => {
    fizruk.workouts = [];
    fizruk.measurements = [{ at: todayAt(8), weightKg: 80 }];
    fizruk.dailyLog = [];
    fizruk.programs = null;
    fizruk.monthlyPlan = null;
  });

  it.each([
    [7, 145],
    [8, 145],
    [11, 140],
  ])(
    "вага 74 кг у журналі о %i порівняно із заміром 80 кг о 8",
    (hour, goal) => {
      fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
      fizruk.dailyLog = [{ at: todayAt(hour), weightKg: 74 }];
      const { result } = renderHook(() =>
        useTrainingDayProtein(prefs(true), 120),
      );
      expect(result.current.proteinGoalG).toBe(goal);
    },
  );
  it("є завершене тренування сьогодні: надбавка 25 г при 80 кг", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current).toMatchObject({ proteinGoalG: 145, bonusG: 25 });
  });

  it("немає тренування: ціль без змін", () => {
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current).toMatchObject({ proteinGoalG: 120, bonusG: 0 });
  });

  it("незавершене тренування не рахується", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: null }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current.bonusG).toBe(0);
  });

  it("тумблер вимкнено: ціль без змін навіть після тренування", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(false), 120),
    );
    expect(result.current).toMatchObject({ proteinGoalG: 120, bonusG: 0 });
  });

  it("без ваги надбавка 20 г", () => {
    fizruk.measurements = [];
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 100),
    );
    expect(result.current).toMatchObject({ proteinGoalG: 120, bonusG: 20 });
  });

  it("без базової цілі нічого не робить", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() => useTrainingDayProtein(prefs(true), 0));
    expect(result.current).toMatchObject({ proteinGoalG: null, bonusG: 0 });
  });

  it("тренування в місячному плані: надбавка діє ще до нього", () => {
    fizruk.monthlyPlan = { days: { [deviceDayKey()]: { templateId: "t1" } } };
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current).toMatchObject({
      proteinGoalG: 145,
      source: "planned",
    });
  });

  it("активна програма: надбавка лише в дні її розкладу", () => {
    const program = BUILTIN_PROGRAMS[0]!;
    fizruk.programs = { activeProgramId: program.id, run: null };
    const scheduled = program.schedule.some(
      (s) => s.day - 1 === weekdayIndex(),
    );
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current.source).toBe(scheduled ? "planned" : null);
  });

  it("пропозиція лише після завершеного тренування з вимкненим тумблером", () => {
    fizruk.monthlyPlan = { days: { [deviceDayKey()]: { templateId: "t1" } } };
    const { result, rerender } = renderHook(
      ({ on }) => useTrainingDayProtein(prefs(on), 120),
      { initialProps: { on: false } },
    );
    expect(result.current.offerG).toBe(0);
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    rerender({ on: false });
    expect(result.current.offerG).toBe(25);
    rerender({ on: true });
    expect(result.current).toMatchObject({ offerG: 0, source: "done" });
  });
});
