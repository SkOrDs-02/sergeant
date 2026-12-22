// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardFacts } from "./DashboardFacts";

afterEach(cleanup);

const EMPTY = {
  last: null,
  onOpenJournal: vi.fn(),
  streakWeeks: 0,
  weeklyWorkoutsCount: 0,
  pr: null,
};

describe("DashboardFacts", () => {
  it("без даних не показує нічого, зокрема нулів", () => {
    const { container } = render(<DashboardFacts {...EMPTY} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("останнє тренування веде в журнал", () => {
    const onOpenJournal = vi.fn();
    render(
      <DashboardFacts
        {...EMPTY}
        last={{ label: "Жим · Присід", daysAgo: 3 }}
        onOpenJournal={onOpenJournal}
      />,
    );
    expect(screen.getByText("3 дні тому")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Останнє тренування/ }));
    expect(onOpenJournal).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, "сьогодні"],
    [1, "вчора"],
    [5, "5 днів тому"],
  ])("%i днів: «%s»", (daysAgo, text) => {
    render(<DashboardFacts {...EMPTY} last={{ label: "Жим", daysAgo }} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("серія несе й тренування цього тижня, без серії лишається тиждень", () => {
    const { rerender } = render(
      <DashboardFacts {...EMPTY} streakWeeks={6} weeklyWorkoutsCount={2} />,
    );
    expect(screen.getByText("6 тижнів")).toBeInTheDocument();
    expect(screen.getByText("2 тренування цього тижня")).toBeInTheDocument();
    rerender(<DashboardFacts {...EMPTY} weeklyWorkoutsCount={1} />);
    expect(screen.queryByText("Серія")).toBeNull();
    expect(screen.getByText("1 тренування")).toBeInTheDocument();
  });

  it("рекорд з повною назвою вправи, старший за 14 днів не показується", () => {
    const pr = {
      exerciseName: "Жим ногами в тренажері",
      weightKg: 82.5,
      daysAgo: 14,
    };
    const { rerender } = render(<DashboardFacts {...EMPTY} pr={pr} />);
    expect(screen.getByText("Жим ногами в тренажері")).toBeInTheDocument();
    expect(screen.getByText("82,5 кг")).toBeInTheDocument();
    rerender(<DashboardFacts {...EMPTY} pr={{ ...pr, daysAgo: 15 }} />);
    expect(screen.queryByText("Рекорд")).toBeNull();
  });
});
