// @vitest-environment jsdom
/**
 * Unit tests for useWaterTracker.
 *
 * The hook wraps the pure water-storage helpers with React state, so
 * testing it exercises the hook wiring with a warmed SQLite cache.
 * Fake timers pin "today" to a fixed date so all add/subtract/reset
 * operations land on the same known key.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
// Гейт «до першого pull» не предмет цього файлу (покритий у
// `useWaterTracker.setDay.test.tsx`): тут журнал працює як після pull.
vi.mock("./usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => false,
}));
import { useWaterTracker } from "./useWaterTracker";

// 2026-06-04 12:00 UTC — a safe mid-day UTC instant that resolves to the
// same local calendar date regardless of host timezone.
const FIXED_NOW = new Date("2026-06-04T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  localStorage.clear();
  __setNutritionSqliteCacheForTests({});
  markInitialPullComplete("water-test-user", {});
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  clearNutritionSqliteCache();
  __resetInitialPullStateForTests();
});

describe("useWaterTracker", () => {
  it("starts at 0 ml when storage is empty", () => {
    const { result } = renderHook(() => useWaterTracker());
    expect(result.current.todayMl).toBe(0);
  });

  it("add() increases todayMl by the given amount", () => {
    const { result } = renderHook(() => useWaterTracker());

    act(() => {
      result.current.add(250);
    });
    expect(result.current.todayMl).toBe(250);

    act(() => {
      result.current.add(300);
    });
    expect(result.current.todayMl).toBe(550);
  });

  it("subtract() decreases todayMl without going below zero", () => {
    const { result } = renderHook(() => useWaterTracker());

    act(() => {
      result.current.add(500);
    });
    act(() => {
      result.current.subtract(200);
    });
    expect(result.current.todayMl).toBe(300);

    // subtract more than available — floor at 0
    act(() => {
      result.current.subtract(9999);
    });
    expect(result.current.todayMl).toBe(0);
  });

  it("reset() zeros today's water", () => {
    const { result } = renderHook(() => useWaterTracker());

    act(() => {
      result.current.add(750);
    });
    expect(result.current.todayMl).toBe(750);

    act(() => {
      result.current.reset();
    });
    expect(result.current.todayMl).toBe(0);
  });

  it("log exposes the full day→ml map for history views", () => {
    const { result } = renderHook(() => useWaterTracker());
    act(() => {
      result.current.add(600);
    });
    expect(result.current.log).toEqual({ "2026-06-04": 600 });
  });

  it("add() updates hook state (SQLite persist covered by integration)", () => {
    // Teardown Phase 3 — the LS write-mirror was removed; persistence now
    // flows through the SQLite dual-write pipeline, a no-op until a
    // dual-write context is registered (covered by the nutrition dualWrite
    // integration tests). This unit test asserts hook behaviour only.
    const { result } = renderHook(() => useWaterTracker());
    act(() => {
      result.current.add(400);
    });
    expect(result.current.todayMl).toBe(400);
  });
});
