// @vitest-environment jsdom
/**
 * Правка води за довільний день, стан «хмара ще не підтягнулась» і чесна
 * помилка, коли запис відкинуто гейтом до першого pull.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onHubBus } from "@shared/lib/modules/hubBus";

let firstPullPending = false;
vi.mock("./usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => firstPullPending,
}));

const saveWaterLog = vi.fn((_log: unknown) => true);
vi.mock("../lib/waterStorage", async () => {
  const actual = await vi.importActual<typeof import("../lib/waterStorage")>(
    "../lib/waterStorage",
  );
  return { ...actual, saveWaterLog: (log: unknown) => saveWaterLog(log) };
});

import { useWaterTracker } from "./useWaterTracker";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-04T12:00:00Z"));
  localStorage.clear();
  firstPullPending = false;
  saveWaterLog.mockReset().mockReturnValue(true);
});
afterEach(() => vi.useRealTimers());

describe("useWaterTracker.setDay", () => {
  it("виправляє значення за минулий день, зберігаючи формат day -> ml", () => {
    const { result } = renderHook(() => useWaterTracker());
    act(() => {
      expect(result.current.setDay("2026-06-01", 1500)).toBe(true);
    });
    expect(result.current.log).toEqual({ "2026-06-01": 1500 });
    act(() => {
      expect(result.current.setDay("2026-06-01", 900)).toBe(true);
    });
    expect(result.current.log["2026-06-01"]).toBe(900);
  });

  it("0 прибирає день, як і «мінус» до нуля", () => {
    const { result } = renderHook(() => useWaterTracker());
    act(() => {
      result.current.setDay("2026-06-01", 700);
    });
    act(() => {
      result.current.setDay("2026-06-01", 0);
    });
    expect(result.current.log).toEqual({});
  });

  it("відхиляє значення поза 0..10000 і кривий ключ дня", () => {
    const { result } = renderHook(() => useWaterTracker());
    act(() => {
      expect(result.current.setDay("2026-06-01", 10_001)).toBe(false);
      expect(result.current.setDay("2026-06-01", -1)).toBe(false);
      expect(result.current.setDay("2026-06-01", Number.NaN)).toBe(false);
      expect(result.current.setDay("вчора", 500)).toBe(false);
      expect(result.current.setDay("2026-02-29", 500)).toBe(false);
    });
    expect(result.current.log).toEqual({});
    act(() => {
      expect(result.current.setDay("2026-06-01", 10_000)).toBe(true);
    });
    expect(result.current.log["2026-06-01"]).toBe(10_000);
  });
});

describe("useWaterTracker до першого pull", () => {
  it("порожній журнал + чекаємо pull: ввід заблоковано, склянка не з'являється", () => {
    firstPullPending = true;
    const { result } = renderHook(() => useWaterTracker());
    expect(result.current.syncing).toBe(true);
    act(() => {
      result.current.add(250);
    });
    act(() => {
      result.current.setDay("2026-06-01", 500);
    });
    expect(result.current.todayMl).toBe(0);
    expect(result.current.log).toEqual({});
  });

  it("є свій запис: pull не блокує ввід", () => {
    const { result, rerender } = renderHook(() => useWaterTracker());
    act(() => {
      result.current.add(250);
    });
    firstPullPending = true;
    rerender();
    expect(result.current.syncing).toBe(false);
    act(() => {
      result.current.add(250);
    });
    expect(result.current.todayMl).toBe(500);
  });

  it("запис, відкинутий гейтом, дає storageErr лише після дії людини", () => {
    saveWaterLog.mockReturnValue(false);
    const { result } = renderHook(() => useWaterTracker());
    expect(saveWaterLog).not.toHaveBeenCalled();
    expect(result.current.storageErr).toBe("");
    act(() => {
      result.current.add(250);
    });
    expect(result.current.storageErr).toMatch(/не збережено/);
    saveWaterLog.mockReturnValue(true);
    act(() => {
      result.current.add(250);
    });
    expect(result.current.storageErr).toBe("");
  });

  it("відмічає ціль води після прийнятого запису", () => {
    saveWaterLog.mockReturnValue(false);
    const onMark = vi.fn();
    const unsubscribe = onHubBus("routineAutoMark", onMark);
    try {
      const { result } = renderHook(() => useWaterTracker(250));
      act(() => {
        result.current.add(250);
      });

      expect(result.current.storageErr).toMatch(/не збережено/);
      expect(onMark).not.toHaveBeenCalled();
      expect(result.current.todayMl).toBe(0);

      saveWaterLog.mockReturnValue(true);
      act(() => {
        result.current.add(250);
      });

      expect(result.current.todayMl).toBe(250);
      expect(onMark).toHaveBeenCalledExactlyOnceWith({
        source: "nutrition_water_goal",
        dayKey: "2026-06-04",
      });
    } finally {
      unsubscribe();
    }
  });

  it("повертає відмову сховища під час правки минулого дня", () => {
    saveWaterLog.mockReturnValue(false);
    const { result } = renderHook(() => useWaterTracker());

    act(() => {
      expect(result.current.setDay("2026-06-01", 500)).toBe(false);
    });

    expect(result.current.log).toEqual({});
    expect(result.current.storageErr).toMatch(/не збережено/);
  });
});
