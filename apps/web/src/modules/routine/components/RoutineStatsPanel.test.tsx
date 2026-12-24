/** @vitest-environment jsdom */
/**
 * Unit tests for RoutineStatsPanel.
 *
 * The component composes several heavy children (HabitHeatmap,
 * HabitRangeGrid) and delegates stats computation to
 * routine streak helpers. We stub these children and pin the system clock
 * (device-local "today" per ADR-0078, `lib/dayAnchor.ts`) so the suite is
 * fast and deterministic.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import type { RoutineState } from "../lib/types";

// Fixed "today" = 2026-07-10 (device-local, TZ=UTC per vitest.config.js).
const FIXED_NOW = new Date("2026-07-10T09:00:00Z");

// Stub heavy children to lightweight markers. The range-grid stub echoes its
// window so the tests can assert which slice the panel asked for.
vi.mock("./HabitHeatmap", () => ({
  HabitHeatmap: ({
    historyWeeks,
    skips,
  }: {
    historyWeeks?: number;
    skips?: Record<string, unknown>;
  }) => (
    <div
      data-testid="habit-heatmap"
      data-history-weeks={historyWeeks}
      data-skip-keys={Object.keys(skips || {}).join(",")}
    />
  ),
}));
vi.mock("./HabitRangeGrid", () => ({
  HabitRangeGrid: ({
    days,
    skips,
    showDots,
  }: {
    days: number;
    skips?: Record<string, unknown>;
    showDots?: boolean;
  }) => (
    <div
      data-testid="habit-range-grid"
      data-dots={String(showDots)}
      data-days={days}
      data-skip-keys={Object.keys(skips || {}).join(",")}
    />
  ),
}));

// Stub streak helpers so we don't need real habit data.
const completionRateForRange = vi.fn(() => ({
  completed: 3,
  scheduled: 7,
  rate: 0.43,
}));
vi.mock("../lib/streaks", () => ({
  completionRateForRange: (...args: unknown[]) =>
    completionRateForRange(...(args as [])),
  longestStreakAcrossHabits: () => 5,
}));

import { RoutineStatsPanel } from "./RoutineStatsPanel";

function makeRoutine(overrides: Partial<RoutineState> = {}): RoutineState {
  return {
    ...defaultRoutineState(),
    habits: [{ id: "h", name: "Вода" }] as RoutineState["habits"],
    completions: { h: ["2026-07-09"] },
    ...overrides,
  };
}

/** Inclusive `[start, end]` window the last rate call was made with. */
function lastRateWindow(): [string, string] {
  const call = completionRateForRange.mock.lastCall as unknown as string[];
  return [call[2]!, call[3]!];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  completionRateForRange.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("RoutineStatsPanel", () => {
  it("renders with role=tabpanel and correct aria attributes", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("id", "routine-panel-stats");
    expect(panel).toHaveAttribute("aria-labelledby", "routine-tab-stats");
  });

  // Знахідка PR-R10: обидва числа тут — крос-звичкові МАКСИМУМИ, а підписи
  // казали «Серія сьогодні» й «Макс. серія», тобто людина читала агрегат як
  // власну суцільну серію. Ці ж два тести її й закріплювали: вони пінували
  // рівно ті підписи, що вводили в оману.
  //
  // Слово «найкраща» взяте з `RoutineCalendarHero`, де ту саму величину вже
  // виправили раніше — дві поверхні мусять називати її однаково.
  it("показує факт замість «0%» і «0/0», коли в зрізі нічого не заплановано", () => {
    // Відсотка від нуля не буває: «0%» при «0/0» подає порожній зріз як
    // провал (критика екранів 2026-09-23).
    completionRateForRange.mockReturnValue({
      completed: 0,
      scheduled: 0,
      rate: 0,
    });
    try {
      render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);
      expect(screen.queryByText("0/0")).toBeNull();
      expect(screen.queryByText(/^0\s*%$/)).toBeNull();
      expect(screen.queryByText("–")).toBeNull();
      expect(
        screen.getByText("Відсотка за цей час ще немає"),
      ).toBeInTheDocument();
    } finally {
      completionRateForRange.mockReturnValue({
        completed: 3,
        scheduled: 7,
        rate: 0.43,
      });
    }
  });

  it("без звичок показує факт, а не тире, нулі серій і порожні сітки", () => {
    render(
      <RoutineStatsPanel
        routine={makeRoutine({ habits: [], completions: {} })}
        currentStreak={0}
      />,
    );
    expect(screen.getByText("Звичок ще немає")).toBeInTheDocument();
    expect(screen.queryByText("–")).toBeNull();
    expect(screen.queryByText("Найкраща серія:")).toBeNull();
    expect(screen.queryByTestId("habit-heatmap")).toBeNull();
    expect(screen.queryByTestId("habit-range-grid")).toBeNull();
  });

  it("до першої позначки каже про це замість відсотка й серії", () => {
    render(
      <RoutineStatsPanel
        routine={makeRoutine({ completions: {} })}
        currentStreak={0}
      />,
    );
    expect(screen.getByText("Позначок ще немає")).toBeInTheDocument();
    expect(screen.queryByText("Найкраща серія:")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("лічильник «N/M» рахується лише по негнучких, а пояснення є тільки з гнучкими", () => {
    const flexible = {
      id: "f",
      name: "Біг",
      recurrence: "flexible",
    } as unknown as RoutineState["habits"][number];
    const daily = {
      id: "d",
      name: "Вода",
      recurrence: "daily",
    } as unknown as RoutineState["habits"][number];
    completionRateForRange.mockImplementation(((habits: unknown[]) =>
      habits.length === 2
        ? { completed: 0.5, scheduled: 1, rate: 0.5 }
        : { completed: 4, scheduled: 7, rate: 0.57 }) as never);
    try {
      render(
        <RoutineStatsPanel
          routine={makeRoutine({ habits: [flexible, daily] })}
          currentStreak={0}
        />,
      );
      expect(
        screen.getByText("4 із 7 запланованих відміток"),
      ).toBeInTheDocument();
      // Пояснення видиме (один елемент, не `title` і не sr-only дубль).
      const note = screen.getByText(
        /Лічильник без звичок „N разів на тиждень“/,
      );
      expect(note).toBeVisible();
      expect(note).not.toHaveClass("sr-only");
      expect(
        screen.getByText("4 із 7 запланованих відміток"),
      ).not.toHaveAttribute("title");
      cleanup();
      completionRateForRange.mockImplementation((() => ({
        completed: 3,
        scheduled: 7,
        rate: 0.43,
      })) as never);
      render(
        <RoutineStatsPanel
          routine={makeRoutine({ habits: [daily] })}
          currentStreak={0}
        />,
      );
      expect(
        screen.getByText("3 із 7 запланованих відміток"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Лічильник без звичок/)).toBeNull();
    } finally {
      completionRateForRange.mockReset();
      completionRateForRange.mockReturnValue({
        completed: 3,
        scheduled: 7,
        rate: 0.43,
      });
    }
  });

  it("лише гнучкі звички: лічильника немає зовсім", () => {
    const flexible = {
      id: "f",
      name: "Біг",
      recurrence: "flexible",
    } as unknown as RoutineState["habits"][number];
    completionRateForRange.mockImplementation(((habits: unknown[]) =>
      habits.length === 1
        ? { completed: 0.5, scheduled: 1, rate: 0.5 }
        : { completed: 0, scheduled: 0, rate: 0 }) as never);
    try {
      const { container } = render(
        <RoutineStatsPanel
          routine={makeRoutine({ habits: [flexible] })}
          currentStreak={0}
        />,
      );
      expect(container.textContent).not.toMatch(/\d+\/\d+/);
    } finally {
      completionRateForRange.mockReset();
      completionRateForRange.mockReturnValue({
        completed: 3,
        scheduled: 7,
        rate: 0.43,
      });
    }
  });

  it("labels the streak row as a best-across-habits aggregate, not a personal run", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={7} />);
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("Найкраща серія:")).toBeInTheDocument();
    expect(screen.getByText("сьогодні")).toBeInTheDocument();
    expect(screen.getByText("за весь час")).toBeInTheDocument();
    // Старі підписи не повертаються непоміченими.
    expect(screen.queryByText("Серія сьогодні")).not.toBeInTheDocument();
    expect(screen.queryByText("Макс. серія")).not.toBeInTheDocument();
  });

  it("renders every range chip and defaults to Місяць", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);
    const chips = screen.getByRole("tablist", { name: "Діапазон статистики" });
    for (const label of ["7 днів", "30 днів", "90 днів", "Рік"]) {
      expect(screen.getByRole("tab", { name: label })).toBeInTheDocument();
    }
    expect(
      chips.querySelector('[aria-selected="true"]')?.textContent,
    ).toContain("30 днів");
    // Default month slice = rolling 30 days ending today.
    expect(lastRateWindow()).toEqual(["2026-06-11", "2026-07-10"]);
    expect(screen.getByText("Виконано за 30 днів")).toBeInTheDocument();
  });

  it("re-scopes the summary window when the range changes", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);

    fireEvent.click(screen.getByRole("tab", { name: "7 днів" }));
    // Тижневий зріз має збігтися зі старим числом під підписом «7 днів».
    expect(lastRateWindow()).toEqual(["2026-07-04", "2026-07-10"]);

    fireEvent.click(screen.getByRole("tab", { name: "90 днів" }));
    expect(lastRateWindow()).toEqual(["2026-04-12", "2026-07-10"]);

    fireEvent.click(screen.getByRole("tab", { name: "Рік" }));
    expect(lastRateWindow()).toEqual(["2025-07-11", "2026-07-10"]);
  });

  it("shows per-habit rows on short ranges and the heatmap on long ones", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);

    // Default (Місяць) → rows.
    expect(screen.getByTestId("habit-range-grid")).toHaveAttribute(
      "data-days",
      "30",
    );
    expect(screen.queryByTestId("habit-heatmap")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "7 днів" }));
    expect(screen.getByTestId("habit-range-grid")).toHaveAttribute(
      "data-days",
      "7",
    );

    fireEvent.click(screen.getByRole("tab", { name: "90 днів" }));
    // Рядки звичок лишаються, але без клітинок: вони вужчі за 3 px.
    expect(screen.getByTestId("habit-range-grid")).toHaveAttribute(
      "data-dots",
      "false",
    );
    expect(screen.getByTestId("habit-heatmap")).toHaveAttribute(
      "data-history-weeks",
      "13",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Рік" }));
    expect(screen.getByTestId("habit-heatmap")).toHaveAttribute(
      "data-history-weeks",
      "53",
    );
  });

  /**
   * PR-R8 (аудит 2026-09): `HabitHeatmap` не отримував `routine.skips`
   * узагалі, тож перемикання Місяць → Квартал безшумно втрачало розрізнення
   * «не зміг» від мовчазного провалу, яке `HabitRangeGrid` уже показує.
   */
  it("wires routine.skips into HabitHeatmap on long ranges", () => {
    const routine = makeRoutine({
      skips: { h1: { "2026-07-01": { reason: "sick", at: "2026-07-01" } } },
    });
    render(<RoutineStatsPanel routine={routine} currentStreak={0} />);

    fireEvent.click(screen.getByRole("tab", { name: "90 днів" }));
    expect(screen.getByTestId("habit-heatmap")).toHaveAttribute(
      "data-skip-keys",
      "h1",
    );
  });

  // PR-R8 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): у короткому
  // зрізі «не зміг» має доїхати і в рядки звичок, і в підсумковий відсоток.
  // Відсоток рахувався без `skips`, тож клітинка казала «не зміг», а число
  // над нею рахувало той самий день провалом.
  it("passes routine.skips to the range grid and to the summary rate", () => {
    const skips = {
      h1: { "2026-07-08": { reason: "sick" as const, at: "2026-07-08" } },
    };
    render(
      <RoutineStatsPanel routine={makeRoutine({ skips })} currentStreak={0} />,
    );

    expect(screen.getByTestId("habit-range-grid")).toHaveAttribute(
      "data-skip-keys",
      "h1",
    );
    const opts = (completionRateForRange.mock.lastCall as unknown[])[4] as {
      pausedFrom?: string;
      skips?: unknown;
    };
    expect(opts).toEqual({ pausedFrom: "2026-07-10", skips });
  });

  it("mounts child widgets", () => {
    render(<RoutineStatsPanel routine={makeRoutine()} currentStreak={0} />);
    expect(screen.getByTestId("habit-range-grid")).toBeInTheDocument();
  });

  it("hides panel content when hidden=true", () => {
    render(
      <RoutineStatsPanel routine={makeRoutine()} currentStreak={0} hidden />,
    );
    const panel = screen.getByRole("tabpanel", { hidden: true });
    expect(panel).toHaveAttribute("hidden");
  });

  it("computes max streak across active habits", () => {
    // longestStreakAcrossHabits is stubbed to return 5 per habit.
    // Two active habits → still 5 (max of [5,5]).
    const routine = makeRoutine({
      habits: [
        { id: "h1", name: "Вода" } as never,
        { id: "h2", name: "Спорт" } as never,
      ],
    });
    render(<RoutineStatsPanel routine={routine} currentStreak={3} />);
    expect(screen.getByText("5")).toBeInTheDocument();
  });
});
