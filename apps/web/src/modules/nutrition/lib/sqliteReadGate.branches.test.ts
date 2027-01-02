// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 * Branch-focused tests for Nutrition SQLite read-path gate.
 */
import { act, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  useNutritionPrefsHydrated,
  useNutritionPrefsSnapshot,
  useNutritionPrefsWritable,
} from "../hooks/useNutritionPrefsHydration";
import { defaultNutritionPrefs } from "./nutritionStorage";
import {
  __closeNutritionSqliteMutationWindow,
  __openNutritionSqliteMutationWindow,
  __resetNutritionSqliteReadGateForTests,
  notifyNutritionSqliteCacheRefresh,
  useNutritionSqliteReadTick,
} from "./sqliteReadGate";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "./sqliteReader";
import { registerNutritionDualWriteContext } from "./sqliteWriter";

afterEach(() => {
  __resetNutritionSqliteReadGateForTests();
});

describe("notifyNutritionSqliteCacheRefresh", () => {
  it("bumps tick when no mutation window is open", () => {
    const { result } = renderHook(() => useNutritionSqliteReadTick());
    expect(result.current).toBe(0);

    act(() => notifyNutritionSqliteCacheRefresh());
    expect(result.current).toBe(1);
  });

  it("defers notify while a mutation window is open", () => {
    const { result } = renderHook(() => useNutritionSqliteReadTick());

    act(() => {
      __openNutritionSqliteMutationWindow();
      notifyNutritionSqliteCacheRefresh();
    });
    expect(result.current).toBe(0);

    act(() => {
      __closeNutritionSqliteMutationWindow();
      notifyNutritionSqliteCacheRefresh();
    });
    expect(result.current).toBe(1);
  });

  it("does not decrement pending windows below zero", () => {
    act(() => {
      __closeNutritionSqliteMutationWindow();
      notifyNutritionSqliteCacheRefresh();
    });
    const { result } = renderHook(() => useNutritionSqliteReadTick());
    expect(result.current).toBe(1);
  });

  it("increments global refresh counter on notify", () => {
    const target = globalThis as typeof globalThis & {
      __sergeantSqliteRefreshCounts?: Record<string, number>;
    };
    const before = target.__sergeantSqliteRefreshCounts?.["nutrition"] ?? 0;
    act(() => notifyNutritionSqliteCacheRefresh());
    expect(target.__sergeantSqliteRefreshCounts?.["nutrition"]).toBe(
      before + 1,
    );
  });
});

describe("__resetNutritionSqliteReadGateForTests", () => {
  it("clears tick and pending windows", () => {
    act(() => {
      __openNutritionSqliteMutationWindow();
      notifyNutritionSqliteCacheRefresh();
      __resetNutritionSqliteReadGateForTests();
    });
    const { result } = renderHook(() => useNutritionSqliteReadTick());
    expect(result.current).toBe(0);
  });
});

describe("готовність налаштувань Їжі", () => {
  const openWriter = () =>
    registerNutritionDualWriteContext({
      getUserId: () => "fixture-user",
      getMigrationClient: async () => null,
      getNow: () => "2026-12-28T00:00:00.000Z",
    });

  afterEach(() => {
    clearNutritionSqliteCache();
  });

  it("окремо реагує на читання prefs і готовність контексту запису", () => {
    const { result } = renderHook(() => ({
      hydrated: useNutritionPrefsHydrated(),
      snapshot: useNutritionPrefsSnapshot(),
    }));
    expect(result.current).toMatchObject({
      hydrated: false,
      snapshot: { writable: false },
    });

    const prefs = { ...defaultNutritionPrefs(), waterGoalMl: 2750 };
    act(() => {
      __setNutritionSqliteCacheForTests({ prefs });
      notifyNutritionSqliteCacheRefresh();
    });
    expect(result.current).toMatchObject({
      hydrated: true,
      snapshot: { writable: false, prefs: { waterGoalMl: 2750 } },
    });

    let closeWriter: (() => void) | undefined;
    act(() => {
      closeWriter = openWriter();
    });
    try {
      expect(result.current.snapshot.writable).toBe(true);
    } finally {
      act(() => closeWriter?.());
    }
    expect(result.current.snapshot.writable).toBe(false);
    expect(result.current.snapshot.prefs.waterGoalMl).toBe(2750);
  });

  it("позначає налаштування лише для читання у серверному знімку", () => {
    __setNutritionSqliteCacheForTests({ prefs: defaultNutritionPrefs() });
    const closeWriter = openWriter();
    function EditorState() {
      return useNutritionPrefsWritable() ? "writable" : "read-only";
    }
    try {
      expect(renderToString(createElement(EditorState))).toBe("read-only");
    } finally {
      closeWriter();
    }
  });
});
