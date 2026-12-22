/** @vitest-environment jsdom */
/**
 * Unit tests for HabitRangeGrid — per-habit cells on short stats ranges.
 *
 * The counting itself is covered by `routine-domain/habitRangeRows.test.ts`;
 * here we pin the rendering contract: one row per habit, an accessible
 * summary per row, a legend, and the empty state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  cleanup,
  within,
} from "@testing-library/react";
import type { Habit, RoutineState } from "../lib/types";

import { HabitRangeGrid } from "./HabitRangeGrid";

// Device-local "today" (ADR-0078) = пт 2026-01-10, so a 7-day window spans
// 2026-01-04..10. Vitest pins `TZ=UTC` (`apps/web/vitest.config.js`), so a
// UTC instant on that calendar day pins the same device-local date.
const FIXED_NOW = new Date("2026-01-10T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

function habit(id: string, name: string, over: Partial<Habit> = {}): Habit {
  return {
    id,
    name,
    archived: false,
    recurrence: "daily",
    startDate: "2026-01-01",
    endDate: null,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    ...over,
  } as Habit;
}

const completions: RoutineState["completions"] = {
  water: ["2026-01-08", "2026-01-09", "2026-01-10"],
  gym: [],
};

function renderGrid(days = 7, extra: Partial<RoutineState> = {}) {
  return render(
    <HabitRangeGrid
      habits={[habit("water", "Вода"), habit("gym", "Спортзал")]}
      completions={completions}
      days={days}
      hint={`останні ${days} днів`}
      {...(extra.skips ? { skips: extra.skips } : {})}
    />,
  );
}

it("розгортає сім дат і зберігає порядок під час переходу назад", () => {
  renderGrid(30);
  const row = screen.getAllByRole("button")[0]!;
  fireEvent.click(row);
  expect(screen.getAllByRole("link")).toHaveLength(7);
  expect(screen.getAllByRole("link")[6]).toHaveAttribute(
    "href",
    "/routine?routineDay=2026-01-10",
  );
  fireEvent.click(screen.getByRole("button", { name: "Раніше" }));
  expect(screen.getAllByRole("link")[6]).toHaveAttribute(
    "href",
    "/routine?routineDay=2026-01-03",
  );
  fireEvent.click(row);
  expect(screen.queryByRole("link")).toBeNull();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("HabitRangeGrid", () => {
  it("renders one row per habit with its name and rate", () => {
    renderGrid();
    expect(screen.getByText("Вода")).toBeInTheDocument();
    expect(screen.getByText("Спортзал")).toBeInTheDocument();
    // 3 з 7 виконано → 43%.
    expect(screen.getByText("3 із 7")).toBeInTheDocument();
    expect(screen.getByText("0 із 7")).toBeInTheDocument();
  });

  it("exposes each row as a single labelled image with cells hidden", () => {
    renderGrid();
    const row = screen.getByRole("img", {
      name: "Вода: 3 з 7 виконано · останні 7 днів",
    });
    // 7 днів → 7 клітинок, кожна декоративна.
    expect(row.children).toHaveLength(7);
    expect(within(row).queryAllByRole("button")).toHaveLength(0);
  });

  it("mentions skipped days in the row summary and drops them from the denominator", () => {
    // OD-29, Р-3 (а), П-18 (А) 2026-11-18: «не зміг» поза знаменником.
    renderGrid(7, {
      skips: {
        gym: { "2026-01-07": { reason: "sick", at: "2026-01-07T08:00:00Z" } },
      },
    });
    expect(
      screen.getByRole("img", {
        name: "Спортзал: 0 з 6 виконано, 1 – не зміг · останні 7 днів",
      }),
    ).toBeInTheDocument();
  });

  it("гнучка звичка: лише відсоток, без «N із M»; решта як було", () => {
    render(
      <HabitRangeGrid
        habits={[
          habit("water", "Вода"),
          habit("run", "Біг", {
            recurrence: "flexible",
            weekdays: [],
            weeklyTargetHistory: [{ from: "2026-01-01", target: 3 }],
          }),
        ]}
        completions={{ water: ["2026-01-10"], run: ["2026-01-05"] }}
        days={7}
        hint="останні 7 днів"
      />,
    );
    // Негнучка: «1 із 7» є; гнучка: лічильника немає, є відсоток в aria-label.
    expect(screen.getByText("1 із 7")).toBeInTheDocument();
    expect(screen.getAllByText(/^\d+ із \d+$/)).toHaveLength(1);
    expect(
      screen.getByRole("img", { name: /^Біг: виконано \d+ % · / }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Біг: .* з .* виконано/)).toBeNull();
  });

  it("гнучка звичка без запланованого у вікні: aria каже «ще нічого не заплановано»", () => {
    // Єдиний день звички заявлено «не зміг»: знаменник порожній, рядок лишився
    // (клітинки несуть інформацію), відсотка немає.
    render(
      <HabitRangeGrid
        habits={[
          habit("water", "Вода"),
          habit("run", "Біг", {
            recurrence: "flexible",
            weekdays: [],
            startDate: "2026-01-10",
            weeklyTargetHistory: [{ from: "2026-01-10", target: 3 }],
          }),
        ]}
        completions={{}}
        skips={{
          run: { "2026-01-10": { reason: "sick", at: "2026-01-10T08:00:00Z" } },
        }}
        days={7}
        hint="останні 7 днів"
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Біг: у цьому періоді ще нічого не заплановано, 1 – не зміг · останні 7 днів",
      }),
    ).toBeInTheDocument();
  });

  it("renders weekday labels on the 7-day slice but not on 30 days", () => {
    const { unmount } = renderGrid(7);
    // Вікно нд 04.01 … сб 10.01 — починається з «Нд».
    expect(screen.getAllByText("Нд").length).toBeGreaterThan(0);
    unmount();

    renderGrid(30);
    expect(screen.queryByText("Нд")).not.toBeInTheDocument();
  });

  it("ставить найслабшу звичку першою", () => {
    renderGrid();
    const rows = screen.getAllByRole("button");
    expect(rows[0]).toHaveTextContent("Спортзал");
    expect(rows[1]).toHaveTextContent("Вода");
    expect(screen.getByText("від найслабшої")).toBeInTheDocument();
  });

  it("пояснює «не зміг» лише тоді, коли такий день є", () => {
    const { unmount } = renderGrid();
    expect(screen.getByText(/Квадратик на день/)).toBeInTheDocument();
    expect(screen.queryByText(/не зміг/)).not.toBeInTheDocument();
    unmount();
    renderGrid(7, {
      skips: {
        gym: { "2026-01-07": { reason: "sick", at: "2026-01-07T08:00:00Z" } },
      },
    });
    expect(screen.getByText(/Товстий контур: не зміг/)).toBeInTheDocument();
  });

  it("без клітинок лишає назву й лічильник", () => {
    render(
      <HabitRangeGrid
        habits={[habit("water", "Вода")]}
        completions={completions}
        days={90}
        hint="останні 90 днів"
        showDots={false}
      />,
    );
    expect(screen.getByText("3 із 10")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText(/Квадратик на день/)).not.toBeInTheDocument();
  });

  it("invites to add the first habit when there are none", () => {
    render(
      <HabitRangeGrid
        habits={[]}
        completions={{}}
        days={7}
        hint="останні 7 днів"
      />,
    );
    expect(screen.getByText(/Звичок ще немає/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("falls back to an explanatory line when nothing is scheduled", () => {
    render(
      <HabitRangeGrid
        habits={[habit("later", "Пізніше", { startDate: "2026-02-01" })]}
        completions={{}}
        days={7}
        hint="останні 7 днів"
      />,
    );
    expect(screen.getByText(/Запланованих звичок немає/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
  it("distinguishes a dated pause from off-schedule days without changing totals", () => {
    render(
      <HabitRangeGrid
        habits={[
          habit("pause", "Пауза", {
            pauseIntervals: [{ from: "2026-01-06", to: "2026-01-07" }],
          }),
        ]}
        completions={{ pause: ["2026-01-08"] }}
        days={7}
        hint="останні 7 днів"
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Пауза: 1 з 5 виконано · останні 7 днів",
      }),
    ).toBeInTheDocument();
    const pauseCells = screen.getAllByTitle(/планована пауза/);
    expect(pauseCells).toHaveLength(2);
    expect(pauseCells[0]).toHaveClass("border-dashed");
  });
  it("legacy pause only marks today and does not rewrite history", () => {
    render(
      <HabitRangeGrid
        habits={[habit("pause", "Пауза", { paused: true })]}
        completions={{}}
        days={7}
        hint="останні 7 днів"
      />,
    );
    expect(
      screen.getByRole("img", {
        name: "Пауза: 0 з 6 виконано · останні 7 днів",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByTitle(/планована пауза/)).toHaveLength(1);
    expect(screen.getAllByTitle(/не виконано/)).toHaveLength(6);
  });
});
