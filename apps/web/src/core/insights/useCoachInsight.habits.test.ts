// @vitest-environment jsdom
/** Виконання звичок у знімку коуча: той самий рахунок, що у «Звітах». */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { aggregateHabits } from "../hub/hubReports.aggregation";

const postInsight = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@shared/api", () => ({
  coachApi: { getMemory: async () => ({ memory: null }), postInsight },
  isApiError: () => false,
}));
vi.mock("@finyk/lib/lsStats", () => ({
  // Одна витрата, щоб знімок пройшов поріг і без звичок.
  readFinykStatsContext: () => ({
    txs: [
      {
        id: "t",
        amount: -100,
        time: Date.parse("2026-09-14T09:00:00Z") / 1000,
      },
    ],
    excludedTxIds: new Set<string>(),
    txSplits: {},
    txCategories: {},
    customCategories: [],
  }),
}));
vi.mock("@routine/lib/routineStorage", () => ({
  loadRoutineState: () => state.current,
}));

// Тиждень пн 14.09 – нд 20.09.2026.
const WEEK = [14, 15, 16, 17, 18, 19, 20].map((d) => `2026-09-${d}`);
const flexible = {
  id: "h",
  name: "Біг",
  recurrence: "flexible",
  weeklyTargetHistory: [{ from: "2026-09-01", target: 2 }],
  startDate: "2026-09-01",
};
const daily = {
  id: "h",
  name: "Читати",
  recurrence: "daily",
  startDate: "2026-09-01",
};

async function routineAt(
  day: string,
  habit: Record<string, unknown>,
  done: string[],
  extra: Record<string, unknown> = {},
) {
  vi.setSystemTime(new Date(`${day}T12:00:00Z`));
  state.current = { habits: [habit], completions: { h: done }, ...extra };
  const client = new QueryClient();
  const { useCoachInsight } = await import("./useCoachInsight");
  renderHook(() => useCoachInsight(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => expect(postInsight).toHaveBeenCalledTimes(1));
  return postInsight.mock.calls[0]![0].snapshot.routine;
}

describe("useCoachInsight: виконання звичок", () => {
  beforeEach(() => {
    localStorage.clear();
    postInsight.mockReset().mockResolvedValue({ insight: "ok" });
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("добрана ціль дає 100%, зайва відмітка не піднімає вище", async () => {
    const done = WEEK.slice(0, 3);
    expect(await routineAt("2026-09-20", flexible, done)).toEqual({
      habitCount: 1,
      overallRate: 100,
    });
  });

  it("ціль, добрана до середи, не чекає кінця тижня", async () => {
    const threeAWeek = {
      ...flexible,
      weeklyTargetHistory: [{ from: "2026-09-01", target: 3 }],
    };
    expect(await routineAt("2026-09-16", threeAWeek, WEEK.slice(0, 3))).toEqual(
      { habitCount: 1, overallRate: 100 },
    );
  });

  it("збігається зі «Звітами» за тих самих записів", async () => {
    const done = [WEEK[0]!, WEEK[2]!];
    const routine = await routineAt("2026-09-17", daily, done);
    const card = aggregateHabits(state.current as never, WEEK.slice(0, 4), {
      pausedFrom: WEEK[3],
      todayKey: WEEK[3],
    });
    expect(routine.overallRate).toBe(50);
    expect(card.pct).toBe(50);
  });

  it("«Не зміг» не рахується провалом, а причина не їде в знімок", async () => {
    const routine = await routineAt("2026-09-15", daily, [WEEK[0]!], {
      skips: { h: { [WEEK[1]!]: { reason: "sick", at: "x" } } },
    });
    expect(routine).toEqual({ habitCount: 1, overallRate: 100 });
  });

  it.each([
    ["гнучка ціль ще досяжна", "2026-09-15", flexible],
    ["понеділок без відміток", "2026-09-14", daily],
  ])("мовчить про звички: %s", async (_name, day, habit) => {
    expect(await routineAt(day, habit, [])).toBeNull();
  });
});
