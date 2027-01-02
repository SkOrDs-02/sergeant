// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { __setFinykSqliteStateCacheForTests } from "../../modules/finyk/lib/sqliteReader";
import { __setFizrukSqliteCacheForTests } from "../../modules/fizruk/lib/sqliteReader";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../modules/routine/lib/sqliteReader";
import { compareMetrics } from "./customLink";
import { shiftDayKey } from "./digestCorrelations";
import {
  evaluateTrial,
  readTrial,
  saveTrial,
  type HabitTrial,
} from "./habitTrial";
import LinkLab from "./LinkLab";
import { linkTrend, summariseTrend, type TrendWeek } from "./linkTrend";

const TODAY = "2026-04-22";
const back = (n: number) => shiftDayKey(TODAY, -n);
/** Перемішано, щоб ряд не йшов за календарем. */
const noise = (i: number) => (i * 7) % 11;

function seed(opts: {
  sleep?: (daysAgo: number) => number | undefined;
  spend?: (daysAgo: number) => number;
  done?: string[];
}) {
  const days = Array.from({ length: 120 }, (_, i) => i);
  __setFizrukSqliteCacheForTests({
    workouts: [],
    dailyLog: days.flatMap((i) => {
      const sleepHours = opts.sleep?.(i);
      return sleepHours === undefined
        ? []
        : [{ id: `s${i}`, at: `${back(i)}T08:00:00`, sleepHours }];
    }),
  } as never);
  __setFinykSqliteStateCacheForTests({
    manualExpenses: opts.spend
      ? days.map((i) => ({
          id: `m${i}`,
          date: `${back(i)}T12:00:00.000Z`,
          description: "Кава",
          amount: opts.spend!(i),
          category: "cafe",
          kind: "expense",
        }))
      : [],
  } as never);
  __setRoutineSqliteStateCacheForTests({
    habits: [
      { id: "h1", name: "Прогулянка", emoji: "check", recurrence: "daily" },
    ],
    habitOrder: ["h1"],
    skips: {},
  } as never);
  __setRoutineSqliteCompletionsCacheForTests({
    completions: { h1: opts.done ?? [] },
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  __setFizrukSqliteCacheForTests({ workouts: [], dailyLog: [] } as never);
  __setFinykSqliteStateCacheForTests({});
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  vi.useRealTimers();
});

describe("власне порівняння", () => {
  it("зворотний збіг каже, що саме меншало", () => {
    seed({
      sleep: (i) => 5 + noise(i) * 0.3,
      spend: (i) => 900 - noise(i) * 50,
    });
    const result = compareMetrics("sleep", "spending", TODAY);
    expect(result.kind).toBe("link");
    if (result.kind !== "link") return;
    expect(result.link.phrase).toBe("Коли сну було більше, витрачено менше");
    expect(result.link.checks).toBeUndefined();
  });

  it("мало спільних днів: каже скільки є", () => {
    seed({ sleep: (i) => (i < 6 ? 7 : undefined), spend: () => 100 });
    expect(compareMetrics("sleep", "spending", TODAY)).toEqual({
      kind: "few",
      n: 5,
    });
  });

  it("звичка й сон на екрані: групи днів і висновок", () => {
    seed({
      sleep: (i) => (i % 2 ? 8 : 6),
      done: Array.from({ length: 30 }, (_, i) => back(i * 2 + 1)),
    });
    render(<LinkLab />);
    fireEvent.click(screen.getByRole("button", { name: /Порівняти самому/ }));
    fireEvent.change(screen.getByLabelText("Що"), {
      target: { value: "habit:h1" },
    });
    fireEvent.change(screen.getByLabelText("З чим"), {
      target: { value: "sleep" },
    });
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain("У дні зі звичкою сну було більше.");
    expect(text).toMatch(/звичайний день 8.год сну/);
    expect(text).toMatch(/звичайний день 6.год сну/);
  });
});

describe("двотижнева перевірка", () => {
  const trial = (startedOn: string): HabitTrial => ({
    habitId: "h1",
    habitName: "Прогулянка",
    metric: "sleep",
    startedOn,
  });
  const during = Array.from({ length: 12 }, (_, i) => back(14 - i));

  it("іде чотирнадцять днів і готова на пʼятнадцятий", () => {
    seed({});
    expect(evaluateTrial(trial(TODAY), TODAY)).toMatchObject({
      day: 1,
      verdict: "running",
    });
    expect(evaluateTrial(trial(back(13)), TODAY).verdict).toBe("running");
    expect(evaluateTrial(trial(back(14)), TODAY).readyOn).toBe(TODAY);
  });

  it("сон став довшим", () => {
    seed({ sleep: (i) => (i <= 14 ? 8 : 6) + noise(i) * 0.05, done: during });
    expect(evaluateTrial(trial(back(14)), TODAY)).toMatchObject({
      verdict: "higher",
      doneBefore: 0,
      doneDuring: 12,
    });
  });

  it("звичка не частіша, ніж до старту: нічого не перевірено", () => {
    seed({
      sleep: (i) => (i <= 14 ? 8 : 6),
      done: Array.from({ length: 28 }, (_, i) => back(i + 1)),
    });
    expect(evaluateTrial(trial(back(14)), TODAY).verdict).toBe("notTested");
  });

  it("без різниці й без записів", () => {
    seed({ sleep: (i) => 7 + noise(i) * 0.05, done: during });
    expect(evaluateTrial(trial(back(14)), TODAY).verdict).toBe("none");
    seed({ done: during });
    expect(evaluateTrial(trial(back(14)), TODAY).verdict).toBe("few");
  });

  it("старт і зупинка на екрані", () => {
    seed({ sleep: () => 7 });
    render(<LinkLab />);
    fireEvent.click(screen.getByRole("button", { name: /за два тижні/ }));
    fireEvent.change(screen.getByLabelText("Звичка"), {
      target: { value: "habit:h1" },
    });
    fireEvent.change(screen.getByLabelText("Що порівняти"), {
      target: { value: "sleep" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Почати сьогодні" }));
    expect(readTrial()).toMatchObject({ habitId: "h1", startedOn: TODAY });
    expect(screen.getByText("Прогулянка: день 1 із 14")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Зупинити перевірку" }));
    expect(readTrial()).toBeNull();
  });

  it("зіпсований запис не ламає екран", () => {
    saveTrial({ ...trial(TODAY), startedOn: "2026-99-99" });
    expect(readTrial()).toBeNull();
  });
});

describe("історія звʼязку", () => {
  it("останній тиждень збігається з карткою", () => {
    seed({
      sleep: (i) => 5 + noise(i) * 0.3,
      spend: (i) => 900 - noise(i) * 50,
    });
    const weeks = linkTrend("sleep", "spending", TODAY);
    expect(weeks).toHaveLength(8);
    const card = compareMetrics("sleep", "spending", TODAY);
    expect(card.kind === "link" && card.link.strength).toBe(weeks.at(-1)!.r);
    expect(summariseTrend(weeks)).toEqual({ since: null, change: null });
  });

  it("називає тиждень, з якого звʼязок помітний, і зміну сили", () => {
    const week = (
      end: string,
      r: number | null,
      notable: boolean,
    ): TrendWeek => ({ end, r, notable });
    expect(
      summariseTrend([
        week("a", 0.2, false),
        week("b", 0.5, true),
        week("c", 0.7, true),
      ]),
    ).toEqual({ since: "b", change: "stronger" });
    expect(
      summariseTrend([week("a", -0.6, true), week("b", 0.5, true)]),
    ).toEqual({ since: "b", change: null });
    expect(
      summariseTrend([week("a", 0.6, true), week("b", 0.1, false)]),
    ).toBeNull();
  });
});
