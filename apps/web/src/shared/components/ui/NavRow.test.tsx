/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavRow } from "./NavRow";

afterEach(cleanup);

describe("NavRow", () => {
  it("один рядок це одна кнопка з назвою, підписом і значенням", () => {
    const onClick = vi.fn();
    render(
      <NavRow
        title="Програми"
        caption="Активна: Сила"
        value={0}
        onClick={onClick}
      />,
    );
    const row = screen.getByRole("button", { name: /Програми/ });
    expect(row).toHaveTextContent("Активна: Сила");
    expect(row).toHaveTextContent("0");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("клас сторінки додається до базових, зокрема розділювач зверху", () => {
    render(
      <NavRow
        title="Мої продукти"
        onClick={vi.fn()}
        className="border-t border-line pt-3"
      />,
    );
    expect(screen.getByRole("button", { name: "Мої продукти" })).toHaveClass(
      "border-t",
      "pt-3",
      "min-h-[52px]",
    );
  });
});
