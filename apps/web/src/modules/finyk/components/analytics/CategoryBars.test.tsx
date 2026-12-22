/** @vitest-environment jsdom */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import { CategoryBars } from "./CategoryBars";

afterEach(cleanup);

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
