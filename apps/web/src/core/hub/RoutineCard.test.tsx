// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const loadRoutineState = vi.fn();
vi.mock("@routine/lib/routineStorage", () => ({
  loadRoutineState: () => loadRoutineState(),
}));

import RoutineCard from "./RoutineCard";
import { localDateKey, reportWindows } from "./hubReports.aggregation";
import { messages } from "@shared/i18n/uk";

// A single habit completed today → non-zero pct for the current week.
function stateWithCompletion(): Record<string, unknown> {
  return {
    habits: [{ id: "h1", archived: false }],
    completions: { h1: [localDateKey()] },
  };
}

describe("RoutineCard", () => {
  beforeEach(() => {
    localStorage.clear();
    loadRoutineState.mockReturnValue({ habits: [], completions: {} });
  });
  afterEach(() => vi.clearAllMocks());

  it("renders collapsed by default with a percent summary and toggles open", () => {
    loadRoutineState.mockReturnValue(stateWithCompletion());
    render(<RoutineCard period="week" offset={0} />);

    const toggle = screen.getByRole("button", { name: /Звички/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByText(/%/).length).toBeGreaterThan(0);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Минулий/i)).toBeInTheDocument();
  });

  // Рішення власника 2026-11-18 (METRICS_VERSION 20): «не зміг» виходить зі
  // знаменника, тож картка Звітів не рахує заявлений пропуск провалом.
  it("«не зміг» поза знаменником: 2 виконано + 5 пропусків за минулий тиждень = 100%", () => {
    const days = reportWindows("week", -1).cur;
    expect(days).toHaveLength(7);
    loadRoutineState.mockReturnValue({
      habits: [
        {
          id: "h1",
          name: "Вода",
          recurrence: "daily",
          startDate: "2020-01-01",
        },
      ],
      completions: { h1: days.slice(0, 2) },
      skips: Object.fromEntries([
        [
          "h1",
          Object.fromEntries(
            days
              .slice(2)
              .map((d) => [d, { reason: "sick", at: `${d}T10:00:00.000Z` }]),
          ),
        ],
      ]),
    });
    render(<RoutineCard period="week" offset={-1} />);
    expect(screen.getAllByText(/100\s?%/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/29\s?%/)).toBeNull();
  });

  describe("scheduled === 0 (усі гнучкі, ціль тижня ще досяжна)", () => {
    // Ср 2026-12-02: ціль 3 без відміток досяжна й у поточному відрізку,
    // й у відрізку минулого тижня «за ті ж дні» → знаменник 0 в обох.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 2, 12, 0, 0));
      loadRoutineState.mockReturnValue({
        habits: [
          {
            id: "f",
            name: "Біг",
            recurrence: "flexible",
            weekdays: [],
            startDate: "2026-11-02",
            weeklyTargetHistory: [{ from: "2026-11-02", target: 3 }],
            archived: false,
            paused: false,
            createdAt: "2026-11-02T08:00:00.000Z",
          },
        ],
        completions: {},
        skips: {},
      });
    });
    afterEach(() => vi.useRealTimers());

    it("згорнута картка: значення «–», дельти нема", () => {
      render(<RoutineCard period="week" offset={0} />);
      const toggle = screen.getByRole("button", { name: /Звички/i });
      expect(toggle).toHaveTextContent("–");
      expect(toggle).not.toHaveTextContent("%");
      expect(toggle).not.toHaveTextContent("—");
    });

    it("розгорнута: головне «–», дельта прихована, рядок «Минулий» теж «–»", () => {
      render(<RoutineCard period="week" offset={0} />);
      fireEvent.click(screen.getByRole("button", { name: /Звички/i }));
      expect(screen.queryByText(/%/)).toBeNull();
      expect(screen.queryByText("—")).toBeNull();
      expect(
        screen.getByText(`${messages.hub.reportPreviousToDate} –`),
      ).toBeInTheDocument();
      expect(
        screen.getByText("–", { selector: ".text-style-headline" }),
      ).toBeInTheDocument();
    });
  });

  it("закритий минулий тиждень (offset -1): prev рахується як завершений, не «–»", () => {
    // Пн 2026-11-30, ціль 3, Пн+Вт відмічені в обох тижнях: і тиждень
    // 23..29, і тиждень 16..22 закриті → 2/3 = 67% в обох.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 12, 0, 0));
    try {
      loadRoutineState.mockReturnValue({
        habits: [
          {
            id: "f",
            name: "Біг",
            recurrence: "flexible",
            weekdays: [],
            startDate: "2026-11-02",
            weeklyTargetHistory: [{ from: "2026-11-02", target: 3 }],
            archived: false,
            paused: false,
            createdAt: "2026-11-02T08:00:00.000Z",
          },
        ],
        completions: {
          f: ["2026-11-16", "2026-11-17", "2026-11-23", "2026-11-24"],
        },
        skips: {},
      });
      render(<RoutineCard period="week" offset={-1} />);
      fireEvent.click(screen.getByRole("button", { name: /Звички/i }));
      expect(
        screen.getByText(
          new RegExp(`${messages.hub.reportPrevious}\\s*67\\s?%`),
        ),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the no-data placeholder with no completions", () => {
    loadRoutineState.mockReturnValue({ habits: [], completions: {} });
    render(<RoutineCard period="week" offset={0} />);
    fireEvent.click(screen.getByRole("button", { name: /Звички/i }));
    expect(
      screen.getByText(messages.hub.reportEmptyHabits),
    ).toBeInTheDocument();
  });

  it("renders the consistency heatmap with completion data", () => {
    loadRoutineState.mockReturnValue(stateWithCompletion());
    render(<RoutineCard period="week" offset={0} />);
    fireEvent.click(screen.getByRole("button", { name: /Звички/i }));
    // Heatmap замінив стовпчиковий графік: контейнер лишається під тим
    // самим aria-label, а дні тепер — клітинки-`div` з per-cell aria-label
    // «DD.MM: N%» (тиждень → 7 клітинок).
    const chart = screen.getByLabelText("Графік");
    const cells = chart.querySelectorAll("[aria-label*='%']");
    expect(cells.length).toBe(7);
  });

  it("ignores archived habits without crashing", () => {
    loadRoutineState.mockReturnValue({
      habits: [{ id: "h1", archived: true }],
      completions: { h1: [localDateKey()] },
    });
    render(<RoutineCard period="month" offset={0} />);
    fireEvent.click(screen.getByRole("button", { name: /Звички/i }));
    expect(
      screen.getByText(messages.hub.reportEmptyHabits),
    ).toBeInTheDocument();
  });
});
