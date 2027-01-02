// @vitest-environment jsdom
/**
 * Status: Active
 *
 * F-10/F-11 (браузерний QA 2026-08-24). `habit_correlation` читав лише
 * Mono-дзеркало, тож у користувача без банку обидві групи днів мали нуль
 * витрат — і тул упевнено відповідав «0 грн/день проти 0 грн/день, різниця
 * 0%». Модель переказувала це як «звʼязку немає», хоча курований графік на
 * тих самих даних показував r=-0.99.
 *
 * Той самий баг уже ловили у `crossActions/dailySeries.ts` (F7 репетиції
 * бета-прогону 2026-08-07) — цей виконавець лишився зі старим всесвітом.
 * Тест пінить обидві половини фіксу: ручні витрати входять у кореляцію, а
 * порожній всесвіт каже «нема даних», а не «різниці нема».
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { handleQueryRoutineAction } from "./queryRoutineActions";
import {
  __setRoutineSqliteStateCacheForTests,
  __setRoutineSqliteCompletionsCacheForTests,
  clearSqliteRoutineStateCache,
  clearSqliteCompletionsCache,
} from "../../../modules/routine/lib/sqliteReader";
import { __setFinykSqliteStateCacheForTests } from "../../../modules/finyk/lib/sqliteReader";
import type { ChatAction } from "./types";

const HABIT_ID = "hab-med";

function call(action: ChatAction): string {
  const out = handleQueryRoutineAction(action);
  if (out == null) throw new Error("handler returned nothing");
  return typeof out === "string" ? out : out.result;
}

/** Дні, коли звичка виконана, і ручні витрати на кожен день вікна. */
function seed(opts: {
  doneDays: string[];
  expenses: Array<{ date: string; amount: number }>;
  habit?: Record<string, unknown>;
  skips?: Record<string, unknown>;
}): void {
  __setRoutineSqliteStateCacheForTests({
    habits: [
      {
        id: HABIT_ID,
        name: "Медитація",
        emoji: "check",
        recurrence: "daily",
        ...opts.habit,
      },
    ],
    habitOrder: [HABIT_ID],
    skips: opts.skips ?? {},
  } as never);
  __setRoutineSqliteCompletionsCacheForTests({
    completions: { [HABIT_ID]: opts.doneDays },
  });
  __setFinykSqliteStateCacheForTests({
    manualExpenses: opts.expenses.map((e, i) => ({
      id: `man-${i}`,
      date: `${e.date}T12:00:00.000Z`,
      description: "Кава",
      amount: e.amount,
      category: "cafe",
      kind: "expense",
    })),
  } as never);
}

beforeEach(() => {
  localStorage.clear();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});

afterEach(() => {
  localStorage.clear();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  __setFinykSqliteStateCacheForTests({});
  vi.useRealTimers();
});

/** Дні 1-21 квітня 2026: сьогодні 22-ге, воно ще триває. */
const APRIL = Array.from(
  { length: 21 },
  (_, i) => `2026-04-${String(i + 1).padStart(2, "0")}`,
);
const EVEN = APRIL.filter((_, i) => i % 2 === 0);

const ask = (period_days: number): string =>
  call({
    name: "habit_correlation",
    input: { habit: "Медитація", against: "spending", period_days },
  } as ChatAction);

describe("habit_correlation: всесвіт витрат і спільне правило", () => {
  it("рахує ручні витрати й каже висновок", () => {
    seed({
      doneDays: EVEN,
      expenses: APRIL.map((date, i) => ({
        date,
        amount: (i % 2 === 0 ? 100 : 900) + i,
      })),
    });
    const out = ask(30);
    expect(out).toContain("Дні зі звичкою (11): звичайний день 110 грн");
    expect(out).toContain("Дні без неї (10): звичайний день 910 грн");
    expect(out).toContain("витрат менше");
    expect(out).toContain("не причина");
  });

  it("одна оренда не робить висновку", () => {
    // Без оренди дні однакові; середнє з нею різниться в десятки разів.
    seed({
      doneDays: EVEN,
      expenses: APRIL.map((date, i) => ({
        date,
        amount: i === 2 ? 14_000 : 200 + ((i * 7) % 5),
      })),
    });
    const out = ask(30);
    expect(out).toContain("помітної різниці немає");
    expect(out).toMatch(/Дні зі звичкою \(11\): звичайний день 20\d грн/);
  });

  it("сьогодні в групи не входить", () => {
    seed({
      doneDays: [...EVEN, "2026-04-22"],
      expenses: [...APRIL, "2026-04-22"].map((date) => ({ date, amount: 50 })),
    });
    expect(ask(30)).toContain("Дні зі звичкою (11)");
  });

  it("каже «нема даних» замість «різниці нема», коли витрат немає взагалі", () => {
    seed({ doneDays: ["2026-04-18"], expenses: [] });

    const out = call({
      name: "habit_correlation",
      input: { habit: "Медитація", against: "spending", period_days: 7 },
    } as ChatAction);

    expect(out).toContain("Немає даних про витрати");
    expect(out).not.toContain("Різниця:");
  });
});

describe("habit_correlation: лише дні, коли від звички чекали відмітки", () => {
  it("вільний день, пауза й «не зміг» не є днями без звички", () => {
    // 2026-04-22 середа. План Пн-Пт: 16 (чт) пауза, 17 (пт) «не зміг»,
    // 18-19 вихідні, 20 (пн) виконано, 21 (вт) пропущено, 22 (ср) виконано.
    seed({
      doneDays: ["2026-04-15", "2026-04-20", "2026-04-22"],
      expenses: [
        { date: "2026-04-16", amount: 900 },
        { date: "2026-04-17", amount: 900 },
        { date: "2026-04-18", amount: 900 },
        { date: "2026-04-19", amount: 900 },
        { date: "2026-04-20", amount: 100 },
        { date: "2026-04-21", amount: 200 },
        { date: "2026-04-22", amount: 100 },
      ],
      habit: {
        recurrence: "weekly",
        weekdays: [0, 1, 2, 3, 4],
        pauseIntervals: [{ from: "2026-04-16", to: "2026-04-16" }],
      },
      skips: {
        [HABIT_ID]: {
          "2026-04-17": { reason: "sick", at: "2026-04-17T08:00:00Z" },
        },
      },
    });

    const out = call({
      name: "habit_correlation",
      input: { habit: "Медитація", against: "spending", period_days: 7 },
    } as ChatAction);

    // 20-те зі звичкою, 21-ше без неї; 22-ге ще триває.
    expect(out).toContain("Днів зі звичкою: 1");
    expect(out).toContain("Днів без неї: 1");
    expect(out).toContain(
      "Не враховано днів без плану, на паузі чи з «не зміг»: 4",
    );
  });

  it("гнучка звичка: дні після добраної тижневої цілі не є днями без звички", () => {
    // Тиждень 13-19 квітня: ціль 2 рази добрано. Тиждень від 20-го: 1 з 2.
    seed({
      doneDays: ["2026-04-16", "2026-04-17", "2026-04-20"],
      expenses: APRIL.map((date) => ({ date, amount: 200 })),
      habit: {
        recurrence: "flexible",
        weeklyTargetHistory: [{ from: "2026-04-06", target: 2 }],
      },
    });

    const out = call({
      name: "habit_correlation",
      input: { habit: "Медитація", against: "spending", period_days: 7 },
    } as ChatAction);

    expect(out).toContain("Днів зі звичкою: 3");
    expect(out).toContain("Днів без неї: 1");
    expect(out).toContain("«не зміг»: 2");
  });

  it("називає невраховані дні й тоді, коли порівнювати нема з чим", () => {
    seed({
      doneDays: [
        "2026-04-16",
        "2026-04-17",
        "2026-04-20",
        "2026-04-21",
        "2026-04-22",
      ],
      expenses: [{ date: "2026-04-21", amount: 200 }],
      habit: { recurrence: "weekly", weekdays: [0, 1, 2, 3, 4] },
    });

    const out = call({
      name: "habit_correlation",
      input: { habit: "Медитація", against: "spending", period_days: 7 },
    } as ChatAction);

    expect(out).toContain("в усі заплановані дні");
    expect(out).toContain("«не зміг»: 2");
  });
});
