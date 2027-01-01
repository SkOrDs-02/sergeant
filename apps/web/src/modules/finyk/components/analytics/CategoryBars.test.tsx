/** @vitest-environment jsdom */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import { CategoryBars } from "./CategoryBars";

afterEach(cleanup);

const MANY = Array.from({ length: 8 }, (_, i) => ({
  categoryId: `c${i}`,
  label: `Категорія ${i}`,
  spent: 800 - i * 100,
}));

describe("CategoryBars — шкала й повернення", () => {
  it("порівняння за межами першої шістки не зсуває шкалу при розгортанні", () => {
    const { container, rerender } = render(
      <CategoryBars
        data={MANY}
        previous={[{ categoryId: "c6", prevMinor: 160000 }]}
      />,
    );
    const firstBar = () => container.querySelector("li [aria-hidden] > span");
    expect(firstBar()).toHaveStyle({ width: "50%" });
    fireEvent.click(screen.getByTestId("finyk-analytics-bars-toggle"));
    expect(firstBar()).toHaveStyle({ width: "50%" });
    expect(screen.getByTestId("category-bar-tick")).toHaveStyle({
      left: "100%",
    });

    rerender(
      <CategoryBars
        data={MANY}
        previous={[{ categoryId: "c6", prevMinor: 160000 }]}
        showBalance={false}
      />,
    );
    expect(firstBar()).toHaveStyle({ width: "100%" });
    expect(screen.queryByTestId("category-bar-tick")).toBeNull();
  });

  it("клавіатурою переходить на перший новий рядок, вказівником не перехоплює фокус", () => {
    render(<CategoryBars data={MANY} onSelectCategory={vi.fn()} />);
    const toggle = screen.getByTestId("finyk-analytics-bars-toggle");
    toggle.focus();
    fireEvent.click(toggle, { detail: 1 });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle, { detail: 0 });
    expect(screen.getByRole("button", { name: /Категорія 6/ })).toHaveFocus();
  });

  it("чекає даних, повертає фокус до категорії за ID і не заважає подальшим діям", () => {
    const props = { onSelectCategory: vi.fn(), restoreCategoryId: "c7" };
    const { rerender } = render(<CategoryBars {...props} />);
    rerender(<CategoryBars {...props} data={MANY.slice(0, 7)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    rerender(<CategoryBars {...props} data={MANY} />);
    expect(screen.getByRole("button", { name: /Категорія 7/ })).toHaveFocus();
    const toggle = screen.getByTestId("finyk-analytics-bars-toggle");
    toggle.focus();
    fireEvent.click(toggle);
    rerender(<CategoryBars {...props} data={[...MANY]} />);
    expect(toggle).toHaveFocus();
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });

  it("передає стан повного списку й повертає його навіть для другого рядка", () => {
    const onSelect = vi.fn();
    const { unmount } = render(
      <CategoryBars data={MANY} onSelectCategory={onSelect} />,
    );
    fireEvent.click(screen.getByTestId("finyk-analytics-bars-toggle"));
    fireEvent.click(screen.getByText("Категорія 1"));
    expect(onSelect).toHaveBeenCalledWith("c1", true);
    unmount();

    render(
      <CategoryBars
        data={MANY}
        restoreCategoryId="c1"
        restoreExpanded
        onSelectCategory={onSelect}
      />,
    );
    expect(screen.getByRole("button", { name: /Категорія 1/ })).toHaveFocus();
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("повернення до видимого рядка не потребує розгортання", () => {
    render(
      <CategoryBars
        data={MANY}
        restoreCategoryId="c3"
        onSelectCategory={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Категорія 3/ })).toHaveFocus();
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });
});

const DATA = [
  { categoryId: "cafe", label: "Кафе", spent: 300 },
  { categoryId: "food", label: "Продукти", spent: 700 },
];

describe("CategoryBars (мова H)", () => {
  it("бари від більшої категорії до меншої, без часток і donut", () => {
    const { container } = render(<CategoryBars data={DATA} />);
    const labels = screen
      .getAllByText(/Кафе|Продукти/)
      .map((n) => n.textContent);
    expect(labels).toEqual(["Продукти", "Кафе"]);
    expect(screen.queryByText(/%/)).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("минулий період: риска на смузі й різниця словами", () => {
    render(
      <CategoryBars
        data={DATA}
        previous={[{ categoryId: "cafe", prevMinor: 50000 }]}
      />,
    );
    expect(screen.getAllByTestId("category-bar-tick")).toHaveLength(1);
    expect(screen.getByText("на 200 менше")).toBeTruthy();
    expect(screen.getByText("тоді не було")).toBeTruthy();
    expect(screen.getByText(/Минулий період:/)).toBeTruthy();
  });

  it("з прихованими сумами минулий період не озвучується", () => {
    render(
      <CategoryBars
        data={DATA}
        previous={[{ categoryId: "cafe", prevMinor: 50000 }]}
        showBalance={false}
      />,
    );
    expect(screen.queryByText(/Минулий період:/)).toBeNull();
    expect(screen.queryByText(/менше|більше/)).toBeNull();
  });

  it("тап по рядку веде в операції категорії", () => {
    const onSelect = vi.fn();
    render(<CategoryBars data={DATA} onSelectCategory={onSelect} />);
    fireEvent.click(screen.getByText("Кафе"));
    expect(onSelect).toHaveBeenCalledWith("cafe");
  });

  it("довгий список згорнутий до шести найбільших, без агрегату «Інше»", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      categoryId: `c${i}`,
      label: `Категорія ${i}`,
      spent: 100 + i,
    }));
    render(<CategoryBars data={many} allLabel="Усі 8 категорій" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.queryByText("Інше")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Усі 8 категорій" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("«Показати всі» тиха кнопка, без тексту стану", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      categoryId: `c${i}`,
      label: `Категорія ${i}`,
      spent: 100 + i,
    }));
    render(<CategoryBars data={many} />);
    const toggle = screen.getByRole("button", { name: "Показати всі (7)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "Показати менше" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Згорнути")).toBeNull();
  });
});
