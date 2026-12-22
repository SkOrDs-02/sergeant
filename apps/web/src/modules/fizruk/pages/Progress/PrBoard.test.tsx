// @vitest-environment jsdom
/**
 * Unit tests for the PrBoard sub-component extracted from Progress.tsx
 * (page-audit-07 F5 coverage + F20 decomposition).
 *
 * Asserts the muscle-group filter strip, the per-group / empty fallbacks,
 * the touch-target sizing on the filter pills (F7), and the select callback.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { PrBoard, type PrEntry } from "./PrBoard";

const PRS: PrEntry[] = [
  {
    id: "bench",
    name: "Жим лежачи",
    muscleGroup: "chest",
    best1rm: 120,
    weightKg: 100,
    reps: 5,
    at: "2026-05-14T18:00:00Z",
  },
  {
    id: "squat",
    name: "Присідання",
    muscleGroup: "legs",
    best1rm: 160,
    weightKg: 140,
    reps: 5,
    at: "2026-05-13T18:00:00Z",
  },
];

/** Чотири рекорди: борд показує три й кнопку «Усі 4». */
const MANY: PrEntry[] = [
  ...PRS,
  { ...PRS[0]!, id: "fly", name: "Розведення", best1rm: 40 },
  { ...PRS[1]!, id: "lunge", name: "Випади", best1rm: 60 },
];

const expand = () =>
  fireEvent.click(screen.getByRole("button", { name: "Усі 4" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PrBoard", () => {
  it("renders all PR rows under the all filter", () => {
    render(
      <PrBoard
        prs={PRS}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{ chest: "Груди", legs: "Ноги" }}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Жим лежачи")).toBeInTheDocument();
    expect(screen.getByText("Присідання")).toBeInTheDocument();
    expect(screen.getByText("100 кг × 5")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Жим лежачи/ }),
    ).toHaveTextContent("14 травня · на один повтор близько 120 кг");
    expect(screen.queryByRole("button", { name: /Усі/ })).toBeNull();
  });

  it("filters rows to the selected muscle group", () => {
    render(
      <PrBoard
        prs={MANY}
        prFilter="chest"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{ chest: "Груди", legs: "Ноги" }}
        onSelect={vi.fn()}
      />,
    );
    expand();
    expect(screen.getByText("Жим лежачи")).toBeInTheDocument();
    expect(screen.queryByText("Присідання")).not.toBeInTheDocument();
  });

  it("filter pills meet the 44px touch-target floor (F7)", () => {
    render(
      <PrBoard
        prs={MANY}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{ chest: "Груди", legs: "Ноги" }}
        onSelect={vi.fn()}
      />,
    );
    expand();
    const allPill = screen.getByRole("button", { name: "Всі" });
    expect(allPill.className).toContain("min-h-[44px]");
    expect(allPill).toHaveAttribute("aria-pressed", "true");
  });

  it("calls onPrFilterChange when a group pill is pressed", () => {
    const onPrFilterChange = vi.fn();
    render(
      <PrBoard
        prs={MANY}
        prFilter="all"
        onPrFilterChange={onPrFilterChange}
        primaryGroupsUk={{ chest: "Груди", legs: "Ноги" }}
        onSelect={vi.fn()}
      />,
    );
    expand();
    fireEvent.click(screen.getByRole("button", { name: "Ноги" }));
    expect(onPrFilterChange).toHaveBeenCalledWith("legs");
  });

  it("показує три рекорди, решту за «Усі N»", () => {
    render(
      <PrBoard
        prs={MANY}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText("Випади")).toBeNull();
    expand();
    expect(screen.getByText("Випади")).toBeInTheDocument();
  });

  it("після перерви головним числом стоїть орієнтир, а не пік", () => {
    render(
      <PrBoard
        prs={[{ ...PRS[0]!, reductionPct: 25, reference1rm: 90 }]}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /90 кг/ })).toHaveTextContent(
      "орієнтир зараз, рекорд 120 кг",
    );
    expect(screen.queryByText("100 кг × 5")).toBeNull();
  });

  it("calls onSelect with the PR id when a row is clicked", () => {
    const onSelect = vi.fn();
    render(
      <PrBoard
        prs={PRS}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByText("Присідання"));
    expect(onSelect).toHaveBeenCalledWith("squat");
  });

  it("shows the no-PR empty state when the list is empty", () => {
    render(
      <PrBoard
        prs={[]}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Поки немає силових рекордів")).toBeInTheDocument();
  });

  it("shows the per-group empty state when the active filter has no rows", () => {
    render(
      <PrBoard
        prs={MANY}
        prFilter="back"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{ chest: "Груди", legs: "Ноги" }}
        onSelect={vi.fn()}
      />,
    );
    expand();
    expect(
      screen.getByText("Для цієї групи мʼязів ще немає рекордів"),
    ).toBeInTheDocument();
  });
});

describe("PrBoard — регрес і застарілий рекорд (канон fizruk §6)", () => {
  it("показує застарілість і просідання проти піка", () => {
    render(
      <PrBoard
        prs={[
          {
            ...PRS[0]!,
            isStale: true,
            isRegression: true,
            deltaVsPeakPct: -12,
          },
        ]}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(/давно не робив/)).toBeTruthy();
    expect(screen.getByText(/-12%/)).toBeTruthy();
  });

  it("свіжий рекорд без просідання жодних позначок не отримує", () => {
    render(
      <PrBoard
        prs={[PRS[0]!]}
        prFilter="all"
        onPrFilterChange={vi.fn()}
        primaryGroupsUk={{}}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText(/давно не робив/)).toBeNull();
    expect(screen.queryByText(/зараз/)).toBeNull();
  });
});
