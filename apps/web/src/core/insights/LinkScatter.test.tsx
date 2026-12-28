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

  it("дні з однаковими й близькими значеннями дають одну точку з числом, разом із сьогодні", () => {
    render(
      <LinkScatter
        points={[
          { key: "2026-12-21", x: 100, y: 4 },
          { key: "2026-12-20", x: 100, y: 4 },
          { key: "2026-12-19", x: 100, y: 4 },
          { key: "2026-12-18", x: 100, y: 2 },
          { key: "2026-12-17", x: 34, y: 3 },
          { key: "2026-12-16", x: 33, y: 3 },
        ]}
        axisX={{ unit: "% звичок за день", hidden: false }}
        axisY={{ unit: "самопочуття, 1–5", hidden: false }}
        label="Шість днів"
      />,
    );
    const dots = screen.getAllByTestId("link-day");
    expect(dots.map((d) => d.dataset["count"])).toEqual(["3", "2", "1"]);
    expect(dots[0]).toHaveTextContent(/^3/);
    expect(dots[0]?.dataset["today"]).toBe("true");
    expect(screen.getByText(/скільки днів мають однакові/)).toBeInTheDocument();
  });

  it("багато розсипаних днів лишаються окремими точками без чисел", () => {
    render(
      <LinkScatter
        points={Array.from({ length: 30 }, (_, i) => ({
          key: `2026-11-${String(i + 1).padStart(2, "0")}`,
          x: i < 2 ? 0 : i * 50,
          y: i < 2 ? 1800 : 1400 + ((i * 370) % 1200),
        }))}
        axisX={{ unit: "₴ за день", hidden: false }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Тридцять днів"
      />,
    );
    expect(screen.getAllByTestId("link-day")).toHaveLength(30);
    expect(screen.queryByText(/скільки днів мають однакові/)).toBeNull();
  });

  it("без збігів пояснення числа не показуємо", () => {
    render(
      <LinkScatter
        points={points}
        axisX={{ unit: "₴ за день", hidden: false }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Три дні"
      />,
    );
    expect(screen.queryByText(/скільки днів мають однакові/)).toBeNull();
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
