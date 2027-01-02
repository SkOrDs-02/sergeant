// Status: Active. Regression for the SQLite workout report.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { Workout } from "@sergeant/fizruk-domain/domain";

import { getCachedFizrukSqliteState } from "@/modules/fizruk/lib/sqliteReader";
import { notifyFizrukSqliteCacheRefresh } from "@/modules/fizruk/lib/sqliteReadGate";
import FitnessCard from "./FitnessCard";

jest.mock("@/modules/fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: jest.fn(),
}));

function workout(day: number, completed: boolean): Workout {
  return {
    id: `workout-${day}`,
    startedAt: new Date(2026, 6, day, 10).toISOString(),
    endedAt: completed ? new Date(2026, 6, day, 11).toISOString() : null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  };
}

it("updates the current and previous workout counts when SQLite warms", () => {
  jest.useFakeTimers({ now: new Date(2026, 6, 23, 12) });
  const read = jest.mocked(getCachedFizrukSqliteState);
  const empty = jest
    .requireActual<typeof import("@/modules/fizruk/lib/sqliteReader")>(
      "@/modules/fizruk/lib/sqliteReader",
    )
    .getCachedFizrukSqliteState();
  try {
    read.mockReturnValue(empty);
    render(<FitnessCard period="week" offset={0} />);
    expect(screen.getByText("0 трен.")).toBeTruthy();

    act(() => {
      read.mockReturnValue({
        ...empty,
        refreshedAt: "2026-07-23T10:00:00Z",
        workouts: [workout(23, true), workout(22, false), workout(16, true)],
      });
      notifyFizrukSqliteCacheRefresh();
    });

    expect(screen.getByText("1 трен.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button"));
    expect(screen.getByText("Минулий: 1 трен.")).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});
