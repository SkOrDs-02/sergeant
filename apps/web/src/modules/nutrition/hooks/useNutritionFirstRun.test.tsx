// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * Unit tests for the `useNutritionFirstRun` routing/banner-latch hook.
 */
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useModuleFirstRun = vi.fn();
vi.mock("../../../core/onboarding/useModuleFirstRun", () => ({
  useModuleFirstRun: (...a: unknown[]) => useModuleFirstRun(...a),
}));

import { useNutritionFirstRun } from "./useNutritionFirstRun";

type Params = Parameters<typeof useNutritionFirstRun>[0];

function makeParams(overrides: Partial<Params> = {}): Params {
  return {
    activePage: "start",
    menuSubTab: "plan",
    ...overrides,
  };
}

beforeEach(() => {
  useModuleFirstRun.mockReturnValue({ firstRun: false, markSeen: vi.fn() });
});

afterEach(() => vi.clearAllMocks());

describe("useNutritionFirstRun", () => {
  it("не ставить «побачив», коли це не перший запуск", () => {
    const markSeen = vi.fn();
    useModuleFirstRun.mockReturnValue({ firstRun: false, markSeen });
    renderHook(() => useNutritionFirstRun(makeParams()));
    expect(markSeen).not.toHaveBeenCalled();
  });

  it("перший візит на «Огляд» ставить «побачив» (без перекидання в меню)", () => {
    const markSeen = vi.fn();
    useModuleFirstRun.mockReturnValue({ firstRun: true, markSeen });
    const { result } = renderHook(() =>
      useNutritionFirstRun(makeParams({ activePage: "start" })),
    );
    expect(markSeen).toHaveBeenCalled();
    // Латч тримає поверхню, але банер видно лише в «Меню → План».
    expect(result.current.firstRunNutritionActive).toBe(false);
  });

  it("marks the first-run surface active on menu/plan", () => {
    useModuleFirstRun.mockReturnValue({ firstRun: true, markSeen: vi.fn() });
    const params = makeParams({ activePage: "menu", menuSubTab: "plan" });
    const { result } = renderHook(() => useNutritionFirstRun(params));
    expect(result.current.firstRunNutritionActive).toBe(true);
  });

  it("exposes markNutritionSeen and a surface setter", () => {
    const markSeen = vi.fn();
    useModuleFirstRun.mockReturnValue({ firstRun: false, markSeen });
    const { result } = renderHook(() => useNutritionFirstRun(makeParams()));
    result.current.markNutritionSeen();
    expect(markSeen).toHaveBeenCalled();
    expect(typeof result.current.setFirstRunNutritionSurface).toBe("function");
  });
});
