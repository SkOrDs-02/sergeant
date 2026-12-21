// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapitalRow } from "./CapitalRow";

afterEach(cleanup);

describe("CapitalRow", () => {
  it("показує суму, мінус боргу й веде в «Активи»", () => {
    const onOpen = vi.fn();
    render(
      <CapitalRow
        networth={-89158}
        excludedAssets={0}
        showBalance
        onOpen={onOpen}
      />,
    );
    const row = screen.getByRole("button", { name: /^Капітал/ });
    expect(row).toHaveTextContent(/−89\s158\s₴/);
    expect(row).not.toHaveTextContent("курсу");
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    [1, "Без 1 валютного активу: немає курсу"],
    [2, "Без 2 валютних активів: немає курсу"],
  ])("каже, скільки активів поза сумою: %i", (excludedAssets, text) => {
    render(
      <CapitalRow networth={1} excludedAssets={excludedAssets} showBalance />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("ховає суму", () => {
    render(
      <CapitalRow networth={89300} excludedAssets={0} showBalance={false} />,
    );
    expect(screen.getByRole("button")).toHaveTextContent("••••");
    expect(screen.queryByText(/89/)).toBeNull();
  });
});
