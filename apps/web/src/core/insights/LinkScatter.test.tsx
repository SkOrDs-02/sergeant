/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LinkScatter, axisTicks } from "./LinkScatter";

describe("axisTicks", () => {
  it("круглі поділки накривають дані", () => {
    expect(axisTicks([120, 1230])).toEqual([0, 500, 1000, 1500]);
    const kcal = axisTicks([1480, 2290]);
    expect(kcal[0]).toBeLessThanOrEqual(1480);
    expect(kcal.at(-1)).toBeGreaterThanOrEqual(2290);
  });

  it("однакові значення не ділять на нуль", () => {
    for (const v of [0, 5, 1800]) {
      const ticks = axisTicks([v, v]);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("LinkScatter", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T12:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  const points = [
    { key: "2026-12-21", x: 991, y: 1790 },
    { key: "2026-12-14", x: 1230, y: 2290 },
    { key: "2026-12-17", x: 120, y: 1610 },
  ];

  it("одна точка на день, сьогодні позначено як незавершений день", () => {
    render(
      <LinkScatter
        points={points}
        axisX={{ unit: "₴ за день", hidden: false }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Три дні"
      />,
    );
    const dots = screen.getAllByTestId("link-day");
    expect(dots).toHaveLength(3);
    expect(dots.filter((d) => d.dataset["today"])).toHaveLength(1);
    expect(screen.getByText("сьогодні, ще триває")).toBeInTheDocument();
    expect(screen.getByText(/^14 /)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Три дні" })).toBeInTheDocument();
  });

  it("сховані суми не друкуються на осі", () => {
    render(
      <LinkScatter
        points={points}
        axisX={{ unit: "₴ за день", hidden: true }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Три дні"
      />,
    );
    expect(screen.queryByText("500")).toBeNull();
    expect(screen.getByText("менше")).toBeInTheDocument();
  });
});
