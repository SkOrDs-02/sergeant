// @vitest-environment jsdom
// Status: Active
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { parseAnalyticsUrl } from "../lib/analyticsUrlState";
import { useCategoryDrilldown } from "./useCategoryDrilldown";

it("переносить рахунок та тег з тижнем на межі місяців і не лишає їх для іншого переходу", () => {
  const navigate = vi.fn();
  const { result } = renderHook(() => useCategoryDrilldown(navigate));
  const today = "2027-01-01";
  const params = new URLSearchParams({
    p: "week",
    from: today,
    acc: "card",
    tag: "кава & чай",
  });
  act(() =>
    result.current.analytics.onSelectCategory(
      "food",
      parseAnalyticsUrl(params, today),
    ),
  );
  expect(navigate).toHaveBeenLastCalledWith(
    "transactions?" +
      new URLSearchParams({ acc: "card", tag: "кава & чай" }).toString(),
  );
  expect(result.current.transactions).toMatchObject({
    categoryFilter: "food",
    categoryRange: { fromKey: "2026-12-28", toKey: "2027-01-03" },
    categoryMonth: { year: 2027, month: 1 },
  });
  act(() => result.current.transactions.onClearCategoryFilter());
  expect(result.current.transactions.categoryFilter).toBeNull();
  act(() =>
    result.current.analytics.onSelectCategory(
      "transport",
      parseAnalyticsUrl(new URLSearchParams(), today),
    ),
  );
  expect(navigate).toHaveBeenLastCalledWith("transactions");
  expect(result.current.transactions).toMatchObject({
    categoryFilter: "transport",
    categoryRange: null,
  });
});
