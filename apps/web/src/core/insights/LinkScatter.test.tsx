/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LinkScatter, axisTicks, groupDots, axisCap } from "./LinkScatter";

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

describe("groupDots", () => {
  const day = (left: number, bottom = 50, isToday = false) => ({
    point: { key: `${left}-${bottom}`, x: left, y: bottom },
    left,
    bottom,
    isToday,
  });
  const shape = (days: ReturnType<typeof day>[]) =>
    groupDots(days, false)
      .map(({ left, count, isToday }) => ({ left, count, isToday }))
      .sort((a, b) => a.left - b.left);

  it("порядок днів не змінює групи, а сьогодні лишається на своєму місці", () => {
    const days = [day(35), day(30), day(30), day(40, 50, true), day(80)];
    const result = shape(days);
    expect(shape([...days].reverse())).toEqual(result);
    expect(shape([days[3]!, days[0]!, days[4]!, days[2]!, days[1]!])).toEqual(
      result,
    );
    expect(result.find((d) => d.isToday)?.left).toBe(40);
    expect(result.reduce((sum, d) => sum + d.count, 0)).toBe(5);
  });

  it("кола з числами не накривають одне одного", () => {
    expect(shape([day(30), day(30), day(36), day(36)])).toHaveLength(1);
    expect(shape([day(30), day(30), day(38), day(38)])).toHaveLength(2);
  });

  it("поодинокі різні дні не зʼєднуються лише через близькість", () => {
    expect(shape([day(30), day(35)])).toHaveLength(2);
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
    expect(
      screen.getByText("сьогодні, ще триває, у порівняння не входить"),
    ).toBeInTheDocument();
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

  it("підпис про сьогодні стоїть під графіком, а не біля точки", () => {
    render(
      <LinkScatter
        points={points}
        axisX={{ unit: "₴ за день", hidden: false }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Три дні"
      />,
    );
    const note = screen.getByText(
      "сьогодні, ще триває, у порівняння не входить",
    );
    expect(screen.getByRole("img")).not.toContainElement(note);
  });

  it("дату крайньої точки не друкуємо поверх сусіднього дня", () => {
    render(
      <LinkScatter
        points={[...points, { key: "2026-12-15", x: 1100, y: 2280 }]}
        axisX={{ unit: "₴ за день", hidden: false }}
        axisY={{ unit: "ккал за день", hidden: false }}
        label="Чотири дні"
      />,
    );
    expect(screen.getAllByTestId("link-day")).toHaveLength(4);
    expect(screen.queryByText(/^14 /)).toBeNull();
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

  it.each(["x", "y"] as const)(
    "шкала оцінки на осі %s: усі пʼять значень, межі не залежать від даних",
    (side) => {
      const rating = {
        unit: "самопочуття, 1–5",
        hidden: false,
        scale: [1, 2, 3, 4, 5],
      };
      const kcal = { unit: "ккал за день", hidden: false };
      const days = [
        { key: "2026-12-10", rate: 3, kcal: 1700 },
        { key: "2026-12-11", rate: 4, kcal: 2300 },
      ];
      render(
        <LinkScatter
          points={days.map((d) =>
            side === "x"
              ? { key: d.key, x: d.rate, y: d.kcal }
              : { key: d.key, x: d.kcal, y: d.rate },
          )}
          axisX={side === "x" ? rating : kcal}
          axisY={side === "y" ? rating : kcal}
          label="Два дні"
        />,
      );
      for (const n of ["1", "2", "3", "4", "5"]) {
        expect(screen.getByText(n).className).not.toContain("hidden");
      }
      expect(screen.queryByText("6")).toBeNull();
      const at = side === "x" ? "left" : "bottom";
      expect(
        screen.getAllByTestId("link-day").map((dot) => dot.style[at]),
      ).toEqual(["50%", "75%"]);
    },
  );
});

describe("axisCap", () => {
  it("ріже вісь лише там, де один-два дні в рази вищі за решту", () => {
    const usual = [100, 200, 300, 400, 500, 600, 700, 300, 200, 100, 400];
    expect(axisCap([...usual, 14000])).toBe(700);
    expect(axisCap([...usual, 900])).toBeNull();
    expect(axisCap([100, 200, 14000])).toBeNull();
  });
});
