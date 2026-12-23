/** @vitest-environment jsdom */
/**
 * Render + interaction tests for RoutineCalendarMonthGrid.
 *
 * The component is purely presentational — it receives all state as
 * props and fires callbacks. The selected day's list lives in
 * `RoutineCalendarPanel` and is tested there.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  RoutineCalendarMonthGrid,
  type RoutineCalendarMonthGridProps,
} from "./RoutineCalendarMonthGrid";

afterEach(cleanup);

function baseProps(
  over: Partial<RoutineCalendarMonthGridProps> = {},
): RoutineCalendarMonthGridProps {
  return {
    monthCursor: { y: 2026, m: 5 }, // June 2026 (0-indexed)
    monthTitle: "Червень 2026",
    cells: [null, null, 1, 2, 3], // 2 padding cells + days 1-3
    monthDayProgress: new Map(),
    completionRate: { completed: 0, scheduled: 0, rate: 0 },
    todayKey: "2026-06-02",
    selectedDay: "2026-06-01",
    goMonth: vi.fn(),
    goToToday: vi.fn(),
    onSelectDay: vi.fn(),
    ...over,
  };
}

describe("RoutineCalendarMonthGrid", () => {
  it("renders the month title", () => {
    render(<RoutineCalendarMonthGrid {...baseProps()} />);
    expect(screen.getByText("Червень 2026")).toBeInTheDocument();
  });

  it("renders weekday header labels Пн…Нд", () => {
    render(<RoutineCalendarMonthGrid {...baseProps()} />);
    for (const d of ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"]) {
      expect(screen.getByText(d)).toBeInTheDocument();
    }
  });

  it("calls goMonth(-1) when the previous-month button is clicked", () => {
    const goMonth = vi.fn();
    render(<RoutineCalendarMonthGrid {...baseProps({ goMonth })} />);
    fireEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    expect(goMonth).toHaveBeenCalledWith(-1);
  });

  it("calls goMonth(1) when the next-month button is clicked", () => {
    const goMonth = vi.fn();
    render(<RoutineCalendarMonthGrid {...baseProps({ goMonth })} />);
    fireEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    expect(goMonth).toHaveBeenCalledWith(1);
  });

  it("«До сьогодні» є лише поза поточним місяцем", () => {
    const goToToday = vi.fn();
    const { rerender } = render(<RoutineCalendarMonthGrid {...baseProps()} />);
    expect(screen.queryByRole("button", { name: "До сьогодні" })).toBeNull();
    rerender(
      <RoutineCalendarMonthGrid
        {...baseProps({ goToToday, todayKey: "2026-07-02" })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "До сьогодні" }));
    expect(goToToday).toHaveBeenCalledTimes(1);
  });

  it("calls onSelectDay with the date key when a day cell is clicked", () => {
    const onSelectDay = vi.fn();
    render(<RoutineCalendarMonthGrid {...baseProps({ onSelectDay })} />);
    // Day 1 → key "2026-06-01"
    const dayBtn = screen.getByRole("button", {
      name: /2026-06-01|понеділ|1.*червня/i,
    });
    fireEvent.click(dayBtn);
    expect(onSelectDay).toHaveBeenCalledWith("2026-06-01");
  });

  it("marks the selected day cell as aria-pressed=true", () => {
    render(
      <RoutineCalendarMonthGrid
        {...baseProps({ selectedDay: "2026-06-02" })}
      />,
    );
    // Day 2 should be aria-pressed
    const pressedBtn = screen
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-pressed") === "true");
    expect(pressedBtn).toBeTruthy();
  });

  it("смужка під датою показує частку зробленого, а не кількість запланованих", () => {
    const { container } = render(
      <RoutineCalendarMonthGrid
        {...baseProps({
          monthDayProgress: new Map([
            ["2026-06-02", { completed: 3, scheduled: 4, rate: 0.75 }],
          ]),
        })}
      />,
    );
    const bars = container.querySelectorAll<HTMLElement>(".bg-chart-routine");
    expect(bars).toHaveLength(1);
    expect(bars[0]!.style.width).toBe("75%");
    expect(
      screen.getByRole("button", { name: /2 червня.*, виконано 3 із 4/ }),
    ).toBeInTheDocument();
  });

  it("день, який ще не настав, смужки не має", () => {
    const { container } = render(
      <RoutineCalendarMonthGrid
        {...baseProps({
          monthDayProgress: new Map([
            ["2026-06-03", { completed: 0, scheduled: 4, rate: 0 }],
          ]),
        })}
      />,
    );
    expect(container.querySelectorAll(".bg-line")).toHaveLength(0);
  });

  it("підсумок місяця: числа, відсоток для дробових часток, нічого наперед", () => {
    const { rerender } = render(
      <RoutineCalendarMonthGrid
        {...baseProps({
          completionRate: { completed: 3, scheduled: 4, rate: 0.75 },
        })}
      />,
    );
    expect(
      screen.getByText("Виконано 3 із 4 запланованих"),
    ).toBeInTheDocument();
    rerender(
      <RoutineCalendarMonthGrid
        {...baseProps({
          completionRate: { completed: 1.5, scheduled: 2, rate: 0.75 },
        })}
      />,
    );
    expect(screen.getByText("Виконано 75% запланованого")).toBeInTheDocument();
    rerender(
      <RoutineCalendarMonthGrid
        {...baseProps({
          todayKey: "2026-05-30",
          completionRate: { completed: 0, scheduled: 4, rate: 0 },
        })}
      />,
    );
    expect(screen.queryByText(/Виконано/)).toBeNull();
  });
});
