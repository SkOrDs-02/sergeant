// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodayOperations } from "./TodayOperations";

const onOpenToday = vi.fn();
const onOpenAll = vi.fn();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe("TodayOperations", () => {
  it("shows the newest operations first with a category and opens the day", () => {
    render(
      <TodayOperations
        showBalance
        onOpenToday={onOpenToday}
        onOpenAll={onOpenAll}
        txCategories={{}}
        customCategories={[]}
        transactions={[1, 2, 3, 4].map((hour) => ({
          id: String(hour),
          description: `Operation ${hour}`,
          amount: -10000,
          time: Date.UTC(2026, 9, 10, hour) / 1000,
          date: new Date(Date.UTC(2026, 9, 10, hour)).toISOString(),
          categoryId: "food",
          type: "expense",
          source: "mono",
          mcc: 5411,
          accountId: null,
          manual: false,
          _source: "mono",
          _accountId: null,
          _manual: false,
        }))}
      />,
    );
    expect(screen.getByText("Operation 4")).toBeInTheDocument();
    expect(screen.queryByText("Operation 1")).not.toBeInTheDocument();
    // Витрати за день уже каже hero.
    expect(screen.queryByText("Витрати")).toBeNull();
    expect(screen.getAllByText(/^Продукти · \d\d:\d\d$/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Operation 4/ }));
    expect(onOpenToday).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Усі операції" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it("не вигадує годину й назву запису, що несе лише день", () => {
    render(
      <TodayOperations
        showBalance
        onOpenToday={onOpenToday}
        onOpenAll={onOpenAll}
        txCategories={{}}
        customCategories={[]}
        transactions={[
          {
            id: "m",
            description: "",
            amount: -46500,
            time: Date.UTC(2026, 9, 10) / 1000,
            date: "2026-10-10",
            categoryId: "food",
            type: "expense",
            source: "manual",
            mcc: 0,
            accountId: null,
            manual: true,
            _source: "manual",
            _accountId: null,
            _manual: true,
          },
        ]}
      />,
    );
    expect(screen.getByText("Ручна витрата")).toBeInTheDocument();
    expect(screen.queryByText(/\d\d:\d\d/)).toBeNull();
  });

  it("is a level-2 section under the page h1 (axe heading-order)", () => {
    render(
      <TodayOperations
        showBalance
        onOpenToday={onOpenToday}
        onOpenAll={onOpenAll}
        txCategories={{}}
        customCategories={[]}
        transactions={[]}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
  });
});
