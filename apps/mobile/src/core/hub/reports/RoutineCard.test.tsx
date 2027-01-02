// Status: Active. Schedule-aware mobile habit report regressions.
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { safeRemoveLS } from "@/lib/storage";
import { notifyRoutineSqliteCacheRefresh } from "@/modules/routine/lib/sqliteReadGate";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "@/modules/routine/lib/sqliteReader";
import RoutineCard from "./RoutineCard";

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 6, 22, 12) }));

afterEach(() => {
  safeRemoveLS("hub_reports_collapsed_v1:habits");
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  jest.useRealTimers();
});

it("distinguishes an empty report, then compares equal elapsed periods using the SQLite schedule", () => {
  render(<RoutineCard period="week" offset={0} />);
  expect(screen.getByText("Немає записів")).toBeTruthy();

  act(() => {
    __setRoutineSqliteStateCacheForTests({
      habits: [
        {
          id: "walk",
          name: "Ходьба",
          recurrence: "weekly",
          weekdays: [0, 2, 4],
        },
      ],
      skips: {
        walk: { "2026-07-22": { reason: "sick", at: "2026-07-22T08:00:00Z" } },
      },
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { walk: ["2026-07-13", "2026-07-17", "2026-07-20"] },
    });
    notifyRoutineSqliteCacheRefresh();
  });

  expect(screen.getByText("100%")).toBeTruthy();
  expect(screen.getByText("+50 п.п.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button"));
  expect(screen.getByText("Минулий: 50%")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "22.07: 0%" })).toBeNull();
  expect(screen.queryByRole("button", { name: "24.07: 0%" })).toBeNull();
});

it("shows a dash when a flexible goal is still attainable", () => {
  __setRoutineSqliteStateCacheForTests({
    habits: [
      {
        id: "walk",
        name: "Ходьба",
        recurrence: "flexible",
        weeklyTargetHistory: [{ from: "2026-07-20", target: 3 }],
      },
    ],
  });
  render(<RoutineCard period="week" offset={0} />);
  expect(screen.getByText("—")).toBeTruthy();
  expect(screen.queryByText("0%")).toBeNull();
});

it("shows the chart for scheduled days with no completions", () => {
  __setRoutineSqliteStateCacheForTests({
    habits: [{ id: "walk", name: "Ходьба", recurrence: "daily" }],
  });
  render(<RoutineCard period="week" offset={0} />);
  expect(screen.getByText("0%")).toBeTruthy();
  fireEvent.press(screen.getByRole("button"));
  expect(screen.getByRole("button", { name: "20.07: 0%" })).toBeTruthy();
  expect(screen.queryByText("Немає даних")).toBeNull();
});

it("compares two closed months across their full calendars, even when their lengths differ", () => {
  __setRoutineSqliteStateCacheForTests({
    habits: [{ id: "walk", name: "Ходьба", recurrence: "daily" }],
  });
  __setRoutineSqliteCompletionsCacheForTests({
    completions: { walk: ["2026-05-31", "2026-06-29", "2026-06-30"] },
  });

  render(<RoutineCard period="month" offset={-1} />);
  expect(screen.getByText("7%")).toBeTruthy();
  fireEvent.press(screen.getByRole("button"));
  expect(screen.getByText("Минулий: 3%")).toBeTruthy();
  expect(screen.getByRole("button", { name: "30.06: 100%" })).toBeTruthy();
});
