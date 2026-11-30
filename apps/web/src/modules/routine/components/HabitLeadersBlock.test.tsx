/** @vitest-environment jsdom */
/**
 * Unit tests for HabitLeadersBlock.
 *
 * The component uses habitCompletionRate + the device-local day-key anchor
 * (`lib/dayAnchor.ts`, ADR-0078) internally; we pin the system clock with
 * fake timers so both `endKey` and `startKey` are deterministic regardless
 * of real wall-clock time. Vitest pins `TZ=UTC` (`apps/web/vitest.config.js`),
 * so "device" here is UTC.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flatMatch } from "@shared/testing/numberText";
import { render, screen, cleanup } from "@testing-library/react";
import type { Habit, RoutineState } from "../lib/types";

// Deterministic "today" — 2026-07-10 12:00 UTC (device-local, TZ=UTC).
const FIXED_NOW = new Date("2026-07-10T12:00:00Z");

// habitCompletionRate: returns rate=1 for habit "h1", rate=0.5 for "h2",
// rate=0.2 for "h3" — good enough to drive best/worst branches.
const rateCalls = vi.hoisted(() => [] as unknown[][]);

vi.mock("../lib/streaks", () => ({
  habitCompletionRate: (
    habit: Habit,
    _completions: string[],
    _start: string,
    _end: string,
    opts?: unknown,
  ) => {
    rateCalls.push([habit.id, opts]);
    const map: Record<
      string,
      { completed: number; scheduled: number; rate: number }
    > = {
      h1: { completed: 10, scheduled: 10, rate: 1 },
      h2: { completed: 5, scheduled: 10, rate: 0.5 },
      h3: { completed: 2, scheduled: 10, rate: 0.2 },
      h4: { completed: 95, scheduled: 100, rate: 0.95 },
      h5: { completed: 9, scheduled: 10, rate: 0.9 },
    };
    return map[habit.id] ?? { completed: 0, scheduled: 0, rate: 0 };
  },
}));

import { HabitLeadersBlock } from "./HabitLeadersBlock";

function makeHabit(id: string, name: string, archived = false): Habit {
  return { id, name, archived } as Habit;
}

type Completions = RoutineState["completions"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("HabitLeadersBlock", () => {
  it("renders nothing when habits array is empty", () => {
    const { container } = render(
      <HabitLeadersBlock habits={[]} completions={{} as Completions} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when all habits are archived", () => {
    const habits = [makeHabit("h1", "Архівована", true)];
    const { container } = render(
      <HabitLeadersBlock habits={habits} completions={{} as Completions} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when habits have zero scheduled days in the window", () => {
    // habitCompletionRate will be mocked to return rate=0 for unknown ids
    const habits = [makeHabit("unknown", "Без плану")];
    const { container } = render(
      <HabitLeadersBlock habits={habits} completions={{} as Completions} />,
    );
    // scheduled=0 → filtered out → best=null → null render
    expect(container.firstChild).toBeNull();
  });

  it("shows best habit but no worst when only one habit has scheduled days", () => {
    const habits = [makeHabit("h1", "Вода")];
    render(
      <HabitLeadersBlock
        habits={habits}
        completions={{ h1: [] } as unknown as Completions}
      />,
    );
    expect(screen.getByText("Найстабільніша")).toBeInTheDocument();
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
    expect(screen.getByText(/Вода/)).toBeInTheDocument();
    // Rate 100%
    expect(screen.getByText(flatMatch(/100 %/))).toBeInTheDocument();
  });

  it("гнучка звичка в лідерах: лише відсоток, без «N/M»", () => {
    const habits = [
      { ...makeHabit("h1", "Біг"), recurrence: "flexible" } as Habit,
      makeHabit("h4", "Вода"),
    ];
    const { container } = render(
      <HabitLeadersBlock
        habits={habits}
        completions={{ h1: [], h4: [] } as unknown as Completions}
      />,
    );
    // h1 (100%) — найкраща, гнучка: без лічильника.
    expect(screen.getByText(flatMatch(/100 %/))).toBeInTheDocument();
    expect(container.textContent).not.toContain("10/10");
  });

  it("негнучка звичка в лідерах лишає «N/M»", () => {
    const habits = [makeHabit("h1", "Вода")];
    const { container } = render(
      <HabitLeadersBlock
        habits={habits}
        completions={{ h1: [] } as unknown as Completions}
      />,
    );
    expect(container.textContent).toContain("10/10");
  });

  it("з двома звичками «Найслабша» не показується, навіть коли розрив великий", () => {
    const habits = [makeHabit("h1", "Вода"), makeHabit("h2", "Спорт")];
    const completions = { h1: [], h2: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);

    expect(screen.getByText("Найстабільніша")).toBeInTheDocument();
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
  });

  it("з трьома звичками й розривом ≥15 п.п. показує і найкращу, і найслабшу", () => {
    const habits = [
      makeHabit("h1", "Вода"),
      makeHabit("h2", "Спорт"),
      makeHabit("h3", "Читання"),
    ];
    const completions = { h1: [], h2: [], h3: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);

    expect(screen.getByText("Найстабільніша")).toBeInTheDocument();
    expect(screen.getByText("Найслабша")).toBeInTheDocument();
    expect(screen.getByText(flatMatch(/100 %/))).toBeInTheDocument();
    expect(screen.getByText(flatMatch(/20 %/))).toBeInTheDocument();
    expect(
      screen.getByText("Найстабільніша й найслабша · 30 днів"),
    ).toBeInTheDocument();
  });

  it("з трьома активними звичками, але двома архівними в сумі <3, «Найслабша» прихована", () => {
    const habits = [
      makeHabit("h1", "Вода"),
      makeHabit("h2", "Спорт"),
      makeHabit("h3", "Читання", true),
    ];
    const completions = { h1: [], h2: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
    expect(screen.getByText("Найстабільніша · 30 днів")).toBeInTheDocument();
  });

  it("з трьома звичками й розривом <15 п.п. показує лише «Найстабільніша»", () => {
    const habits = [
      makeHabit("h1", "Вода"),
      makeHabit("h4", "Йога"),
      makeHabit("h5", "Читання"),
    ];
    const completions = { h1: [], h4: [], h5: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
    expect(screen.getByText("Найстабільніша · 30 днів")).toBeInTheDocument();
  });

  it("hides worst card when best and worst happen to be the same habit (single active)", () => {
    // With a single habit, worst === best; component guards against that.
    const habits = [makeHabit("h1", "Читання")];
    const completions = { h1: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);

    expect(screen.getByText("Найстабільніша")).toBeInTheDocument();
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
  });

  it("без «Найслабша» заголовок теж без неї: 'Найстабільніша · 30 днів'", () => {
    const habits = [makeHabit("h1", "Медитація")];
    const completions = { h1: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);
    expect(screen.getByText("Найстабільніша · 30 днів")).toBeInTheDocument();
  });

  it("skips archived habits while still showing non-archived ones", () => {
    const habits = [
      makeHabit("h1", "Активна"),
      makeHabit("h2", "Архівована", true),
    ];
    const completions = { h1: [], h2: [] } as unknown as Completions;
    render(<HabitLeadersBlock habits={habits} completions={completions} />);
    // Only h1 is active → shows best, no worst
    expect(screen.getByText("Найстабільніша")).toBeInTheDocument();
    expect(screen.queryByText("Найслабша")).not.toBeInTheDocument();
    expect(screen.getByText(/Активна/)).toBeInTheDocument();
  });
  it("passes the habit's «не зміг» days so they leave the denominator (П-18 (А))", () => {
    rateCalls.length = 0;
    const sick = { reason: "sick" as const, at: "2026-07-09T08:00:00Z" };
    render(
      <HabitLeadersBlock
        habits={[makeHabit("h1", "Вода"), makeHabit("h2", "Біг")]}
        completions={{} as Completions}
        skips={{ h2: { "2026-07-09": sick } }}
      />,
    );
    expect(rateCalls).toContainEqual([
      "h2",
      { skips: { "2026-07-09": sick }, pausedFrom: "2026-07-10" },
    ]);
    expect(rateCalls).toContainEqual([
      "h1",
      { skips: undefined, pausedFrom: "2026-07-10" },
    ]);
  });
});
