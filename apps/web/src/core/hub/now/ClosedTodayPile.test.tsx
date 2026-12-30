// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ClosedTodayItem } from "./closedToday";

const mocks = vi.hoisted(() => ({
  items: [] as ClosedTodayItem[],
  compute: vi.fn(),
}));
vi.mock("./closedToday", () => ({
  computeClosedToday: (...args: unknown[]) => {
    mocks.compute(...args);
    return mocks.items;
  },
}));

const { ClosedTodayPile } = await import("./ClosedTodayPile");

describe("ClosedTodayPile", () => {
  beforeEach(() => {
    mocks.items = [];
    mocks.compute.mockClear();
  });

  it("порожня купа не рендериться взагалі", () => {
    const { container } = render(
      <ClosedTodayPile
        activeModules={["finyk"]}
        recs={[]}
        onOpenModule={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("рядок — предмет дня, твердження і число; тап відкриває модуль", () => {
    mocks.items = [
      {
        module: "routine",
        label: "Звички",
        statement: "усі відмічені",
        value: "5/5",
      },
      {
        module: "finyk",
        label: "Витрати",
        statement: "записано · у межах лімітів",
        value: "250 ₴",
      },
    ];
    const onOpenModule = vi.fn();
    render(
      <ClosedTodayPile
        activeModules={["finyk", "routine"]}
        recs={[]}
        onOpenModule={onOpenModule}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Закрито" }),
    ).toBeInTheDocument();
    const rows = screen.getAllByTestId("closed-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Звички");
    expect(rows[0]).toHaveTextContent("усі відмічені");
    expect(rows[0]).toHaveTextContent("5/5");

    fireEvent.click(rows[1]!);
    expect(onOpenModule).toHaveBeenCalledWith("finyk");
  });

  it("не повторює звички, коли «Зараз» уже каже, що їх закрито", () => {
    mocks.items = [
      {
        module: "routine",
        label: "Звички",
        statement: "усі відмічені",
        value: "5/5",
      },
    ];
    const { container } = render(
      <ClosedTodayPile
        activeModules={["routine"]}
        recs={[]}
        onOpenModule={vi.fn()}
        habitsClosed
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("перераховується на тік сховища", () => {
    const { rerender } = render(
      <ClosedTodayPile
        activeModules={["finyk"]}
        recs={[]}
        onOpenModule={vi.fn()}
        storageBump={1}
      />,
    );
    rerender(
      <ClosedTodayPile
        activeModules={["finyk"]}
        recs={[]}
        onOpenModule={vi.fn()}
        storageBump={2}
      />,
    );
    expect(mocks.compute).toHaveBeenCalledTimes(2);
  });

  it("сховане нагадування без галочки й поза лічильником, «Повернути» ставить його назад", () => {
    mocks.compute.mockReturnValue([]);
    const item = {
      id: "fizruk_long_break",
      module: "fizruk" as const,
      priority: 80,
      title: "Тренування не відмічене",
      action: { kind: "open_module" as const, module: "fizruk" },
    };
    const onUncheck = vi.fn();
    render(
      <ClosedTodayPile
        activeModules={["fizruk"]}
        recs={[]}
        onOpenModule={vi.fn()}
        checked={[item]}
        onUncheck={onUncheck}
      />,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByTestId("hidden-now-row")).toHaveTextContent(
      "Нагадування приховано до завтра",
    );
    expect(screen.queryByText("1")).toBeNull();
    const row = screen.getByRole("button", {
      name: "Повернути: Тренування не відмічене",
    });
    fireEvent.click(row);
    expect(onUncheck).toHaveBeenCalledWith(item);
  });

  it("повернення пункту переносить фокус у «Зараз» до розмонтування рядка", () => {
    mocks.compute.mockReturnValue([]);
    const item = {
      id: "fizruk_long_break",
      module: "fizruk" as const,
      priority: 80,
      title: "Тренування не відмічене",
      action: { kind: "open_module" as const, module: "fizruk" },
    };
    render(
      <>
        <h2 id="now-pile-heading" tabIndex={-1}>
          Зараз
        </h2>
        <ClosedTodayPile
          activeModules={["fizruk"]}
          recs={[]}
          onOpenModule={vi.fn()}
          checked={[item]}
          onUncheck={vi.fn()}
        />
      </>,
    );
    const row = screen.getByRole("button", {
      name: /Тренування не відмічене/,
    });
    row.focus();
    fireEvent.click(row);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Зараз" }),
    );
  });
});
