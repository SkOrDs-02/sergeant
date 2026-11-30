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
  }),
}));
vi.mock("../../fizruk/lib/sqliteReadGate", () => ({
  useFizrukSqliteReadTick: () => 0,
}));
vi.mock("@shared/hooks/useDeviceDayKey", () => ({
  useDeviceDayKey: () => deviceDayKey(),
}));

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
  });

  it("є завершене тренування сьогодні: надбавка 25 г при 80 кг", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current).toEqual({ proteinGoalG: 145, bonusG: 25 });
  });

  it("немає тренування: ціль без змін", () => {
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 120),
    );
    expect(result.current).toEqual({ proteinGoalG: 120, bonusG: 0 });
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
    expect(result.current).toEqual({ proteinGoalG: 120, bonusG: 0 });
  });

  it("без ваги надбавка 20 г", () => {
    fizruk.measurements = [];
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() =>
      useTrainingDayProtein(prefs(true), 100),
    );
    expect(result.current).toEqual({ proteinGoalG: 120, bonusG: 20 });
  });

  it("без базової цілі нічого не робить", () => {
    fizruk.workouts = [{ startedAt: todayAt(9), endedAt: todayAt(10) }];
    const { result } = renderHook(() => useTrainingDayProtein(prefs(true), 0));
    expect(result.current).toEqual({ proteinGoalG: null, bonusG: 0 });
  });
});
