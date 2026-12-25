// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { ReactElement } from "react";
import { HabitPauseSection } from "./HabitPauseSection";
import type { Habit } from "../lib/types";

const pauseHabitBetween = vi.fn((s: unknown) => s);
const resumeHabitFrom = vi.fn((s: unknown) => s);
const cancelPlannedPause = vi.fn((s: unknown) => s);

vi.mock("../lib/routineStorage", () => ({
  loadRoutineState: () => ({ completions: {} }),
  pauseHabitBetween: (...a: unknown[]) => pauseHabitBetween(...(a as [never])),
  resumeHabitFrom: (...a: unknown[]) => resumeHabitFrom(...(a as [never])),
  cancelPlannedPause: (...a: unknown[]) =>
    cancelPlannedPause(...(a as [never])),
}));

const TODAY = "2026-08-02";

/** Форма паузи згорнута в рядок «Пауза»: тест відкриває її, як людина. */
function renderOpen(ui: ReactElement) {
  const view = render(ui);
  fireEvent.click(screen.getByRole("button", { name: /^Пауза/ }));
  return view;
}

function habit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: "h1",
    name: "Зарядка",
    recurrence: "daily",
    startDate: "2026-01-01",
    ...overrides,
  };
}

/** `setRoutine` тут — заглушка: зміна рахується в обробнику, перевіряємо, ЩО викликано. */
const runUpdater = (_next: unknown) => {};

beforeEach(() => {
  pauseHabitBetween.mockClear();
  resumeHabitFrom.mockClear();
  cancelPlannedPause.mockClear();
});
afterEach(cleanup);

describe("HabitPauseSection", () => {
  it("заявляє датовану паузу з обома межами", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^З/), {
      target: { value: "2026-08-10" },
    });
    fireEvent.change(screen.getByLabelText(/^По/), {
      target: { value: "2026-08-17" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Поставити паузу" }));

    expect(pauseHabitBetween).toHaveBeenCalledWith(
      expect.anything(),
      "h1",
      "2026-08-10",
      "2026-08-17",
    );
  });

  it("повторний тап після запису нічого не змінює", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^З/), {
      target: { value: "2026-08-10" },
    });
    fireEvent.change(screen.getByLabelText(/^По/), {
      target: { value: "2026-08-17" },
    });
    const declare = screen.getByRole("button", { name: "Поставити паузу" });
    fireEvent.click(declare);
    fireEvent.click(declare);
    expect(pauseHabitBetween).toHaveBeenCalledTimes(1);
    expect(declare).toBeDisabled();
  });

  it("заплановану паузу можна скасувати до початку", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit({
          pauseIntervals: [{ from: "2026-08-10", to: "2026-08-17" }],
        })}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Скасувати паузу: 10.08.2026 – 17.08.2026",
      }),
    );
    expect(cancelPlannedPause).toHaveBeenCalledWith(
      expect.anything(),
      "h1",
      "2026-08-10",
    );
  });

  it("порожня друга межа їде як відкритий інтервал", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Поставити паузу" }));
    expect(pauseHabitBetween).toHaveBeenCalledWith(
      expect.anything(),
      "h1",
      TODAY,
      null,
    );
  });

  it("складає дати у мобільну колонку без взаємного накладання", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );

    const dateGroup = screen.getByRole("group", { name: "Пауза" });
    expect(dateGroup).toHaveClass("grid", "min-w-0", "grid-cols-1");
    expect(dateGroup).toHaveClass("sm:grid-cols-2");

    for (const input of [
      screen.getByLabelText(/^З/),
      screen.getByLabelText(/^По/),
    ]) {
      expect(input).toHaveClass("min-w-0", "max-w-full");
      expect(input).toHaveClass("[min-inline-size:0]", "[inline-size:100%]");
    }
  });

  it("активна пауза показує межі й пропонує повернутись", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit({
          pauseIntervals: [{ from: "2026-08-01", to: "2026-08-09" }],
        })}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );

    expect(
      screen.getByText("На паузі 01.08.2026 – 09.08.2026"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Повернутись сьогодні" }),
    );
    expect(resumeHabitFrom).toHaveBeenCalledWith(
      expect.anything(),
      "h1",
      TODAY,
    );
  });

  it("єдина запланована пауза видна поруч з активною", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit({
          pauseIntervals: [
            { from: "2026-08-01", to: "2026-08-05" },
            { from: "2026-08-20", to: "2026-08-25" },
          ],
        })}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );
    expect(screen.getByRole("listitem").textContent).toContain("Заплановано");
  });

  it("майбутня пауза показана окремо, а форма лишається доступною", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit({
          pauseIntervals: [{ from: "2026-09-01", to: "2026-09-07" }],
        })}
        todayKey={TODAY}
        setRoutine={runUpdater as never}
      />,
    );
    expect(
      screen.getByText("Заплановано: 01.09.2026 – 07.09.2026"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Поставити паузу" }),
    ).toBeInTheDocument();
  });

  it("якщо сьогодні вже відмічено, «З» за замовчуванням завтра", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        completedDays={[TODAY]}
        setRoutine={runUpdater as never}
      />,
    );
    expect(screen.getByLabelText(/^З/)).toHaveValue("2026-08-03");
  });

  it("якщо сьогодні не відмічено, «З» за замовчуванням сьогодні", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        completedDays={[]}
        setRoutine={runUpdater as never}
      />,
    );
    expect(screen.getByLabelText(/^З/)).toHaveValue(TODAY);
  });

  it("показує підказку, коли обрана дата вже має відмітку, і не блокує", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        completedDays={["2026-08-10"]}
        setRoutine={runUpdater as never}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(screen.getByLabelText(/^З/), {
      target: { value: "2026-08-10" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      /виконані дні в межах паузи/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Поставити паузу" }));
    expect(pauseHabitBetween).toHaveBeenCalled();
  });

  it("відкрита пауза (без «По») теж підказує про відмітки від «З» до сьогодні", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        completedDays={["2026-08-02"]}
        setRoutine={runUpdater as never}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^З/), {
      target: { value: "2026-08-01" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "У цих днях уже є відмітки",
    );
  });

  it("«По» раніше за «З»: інлайн-помилка, поле не очищається, пауза не ставиться", () => {
    renderOpen(
      <HabitPauseSection
        habit={habit()}
        todayKey={TODAY}
        completedDays={[]}
        setRoutine={runUpdater as never}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^По/), {
      target: { value: "2026-07-01" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Дата «По» має бути не раніше за «З».",
    );
    expect(screen.getByLabelText(/^По/)).toHaveValue("2026-07-01");
    pauseHabitBetween.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Поставити паузу" }));
    expect(pauseHabitBetween).not.toHaveBeenCalled();
  });
});
