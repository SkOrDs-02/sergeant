// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { STORAGE_KEYS, deviceDayKey } from "@sergeant/shared";
import type { DailySeries } from "../lib/chatActions/crossActions/dailySeries";
import {
  REQUIRED_CONSECUTIVE_CHECKS,
  consecutiveChecks,
  pairHistoryKey,
  readLinkCheckHistory,
  recordAndCountChecks,
  recordWeeklyChecks,
} from "./crossModuleLinkHistory";
import {
  gradeCrossModuleLink,
  STABLE_N,
  STRONG_R,
} from "./crossModuleLinkTiers";

const KEY = STORAGE_KEYS.CROSS_MODULE_LINK_HISTORY;

// Понеділки поспіль: тижневий ключ - це дата понеділка.
const WEEK_1 = new Date("2026-09-07T10:00:00").getTime();
const WEEK_2 = new Date("2026-09-14T10:00:00").getTime();
const WEEK_3 = new Date("2026-09-21T10:00:00").getTime();
// Середина того ж тижня, що й WEEK_3 - для перевірки ідемпотентності.
const WEEK_3_LATER = new Date("2026-09-24T18:00:00").getTime();

const PAIR = { a: "spending", b: "workout_volume" } as const;

function series(
  days: Record<string, [number | undefined, number | undefined]>,
): DailySeries {
  const keys = Object.keys(days).sort();
  return {
    from: keys[0] ?? "",
    to: keys.at(-1) ?? "",
    days: keys,
    metrics: [PAIR.a, PAIR.b],
    raw: {
      [PAIR.a]: keys.map((k) => days[k]?.[0]),
      [PAIR.b]: keys.map((k) => days[k]?.[1]),
    },
  };
}

/** Ряд, у якому найновіший спільний запис припадає на день `now`. */
const seriesTo = (now: number) => series({ [deviceDayKey(now)]: [100, 500] });

describe("crossModuleLinkHistory", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("порожня історія означає нуль перевірок, а не помилку", () => {
    expect(readLinkCheckHistory()).toEqual({});
    expect(consecutiveChecks({}, PAIR.a, PAIR.b, WEEK_1)).toBe(0);
  });

  it("рахує тижні поспіль", () => {
    recordWeeklyChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    const afterTwo = recordWeeklyChecks([PAIR], seriesTo(WEEK_2), WEEK_2);
    expect(consecutiveChecks(afterTwo, PAIR.a, PAIR.b, WEEK_2)).toBe(2);

    const afterThree = recordWeeklyChecks([PAIR], seriesTo(WEEK_3), WEEK_3);
    expect(consecutiveChecks(afterThree, PAIR.a, PAIR.b, WEEK_3)).toBe(3);
  });

  it("пропущений тиждень скидає лічильник", () => {
    recordWeeklyChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    const history = recordWeeklyChecks([PAIR], seriesTo(WEEK_3), WEEK_3);
    expect(consecutiveChecks(history, PAIR.a, PAIR.b, WEEK_3)).toBe(1);
  });

  it("повний тиждень без перевірки обриває серію", () => {
    const history = recordWeeklyChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    expect(consecutiveChecks(history, PAIR.a, PAIR.b, WEEK_3)).toBe(0);
  });

  describe("новий тиждень без нових спільних днів", () => {
    const SUNDAY = new Date("2026-09-13T23:59:00").getTime();
    const MONDAY = new Date("2026-09-14T00:01:00").getTime();
    const key = pairHistoryKey(PAIR.a, PAIR.b);
    const sundaySeries = series({
      "2026-09-12": [200, 0],
      "2026-09-13": [100, 500],
    });

    it("північ понеділка не піднімає ступінь", () => {
      recordAndCountChecks([PAIR], sundaySeries, SUNDAY);
      const monday = recordAndCountChecks([PAIR], sundaySeries, MONDAY);
      expect(monday.get(key)).toBe(1);
      expect(gradeCrossModuleLink(STABLE_N, STRONG_R, monday.get(key))).toBe(1);
    });

    it("структурні нулі нового дня не рахуються записом", () => {
      recordAndCountChecks([PAIR], sundaySeries, SUNDAY);
      const zeros = series({ "2026-09-13": [100, 500], "2026-09-14": [0, 0] });
      expect(recordAndCountChecks([PAIR], zeros, MONDAY).get(key)).toBe(1);
    });

    it("день без другої метрики не є спільним", () => {
      recordAndCountChecks([PAIR], sundaySeries, SUNDAY);
      const half = series({
        "2026-09-13": [100, 500],
        "2026-09-14": [undefined, 500],
      });
      expect(recordAndCountChecks([PAIR], half, MONDAY).get(key)).toBe(1);
    });

    it("новий спільний день того ж тижня зараховує перевірку", () => {
      recordAndCountChecks([PAIR], sundaySeries, SUNDAY);
      recordAndCountChecks([PAIR], sundaySeries, MONDAY);
      const later = new Date("2026-09-16T20:00:00").getTime();
      const counts = recordAndCountChecks([PAIR], seriesTo(later), later);
      expect(counts.get(key)).toBe(2);
    });

    it("уже зароблений ступінь у понеділок не падає", () => {
      recordAndCountChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
      recordAndCountChecks([PAIR], seriesTo(WEEK_2), WEEK_2);
      const counts = recordAndCountChecks([PAIR], seriesTo(WEEK_2), WEEK_3);
      expect(counts.get(key)).toBe(2);
    });

    it("старий запис без дня читається, а новим є лише день після його тижня", () => {
      localStorage.setItem(KEY, JSON.stringify({ [key]: ["2026-09-07"] }));
      expect(recordAndCountChecks([PAIR], sundaySeries, MONDAY).get(key)).toBe(
        1,
      );
      expect(
        recordAndCountChecks([PAIR], seriesTo(MONDAY), MONDAY).get(key),
      ).toBe(2);
    });
  });

  it("повторний виклик у межах тижня нічого не додає", () => {
    recordWeeklyChecks([PAIR], seriesTo(WEEK_3), WEEK_3);
    const history = recordWeeklyChecks(
      [PAIR],
      seriesTo(WEEK_3_LATER),
      WEEK_3_LATER,
    );
    expect(history[pairHistoryKey(PAIR.a, PAIR.b)]).toHaveLength(1);
    expect(consecutiveChecks(history, PAIR.a, PAIR.b, WEEK_3_LATER)).toBe(1);
  });

  it("ключ пари не залежить від порядку метрик", () => {
    recordWeeklyChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    const history = recordWeeklyChecks(
      [{ a: PAIR.b, b: PAIR.a }],
      seriesTo(WEEK_2),
      WEEK_2,
    );
    expect(consecutiveChecks(history, PAIR.b, PAIR.a, WEEK_2)).toBe(2);
  });

  it("зіпсоване сховище деградує до першого ступеня, а не падає", () => {
    localStorage.setItem(KEY, '{"spending|workout_volume": "не масив"}');
    expect(readLinkCheckHistory()).toEqual({});

    const counts = recordAndCountChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    const checks = counts.get(pairHistoryKey(PAIR.a, PAIR.b)) ?? 0;
    expect(checks).toBe(1);
    expect(gradeCrossModuleLink(STABLE_N, STRONG_R, checks)).toBe(1);
  });

  it("recordAndCountChecks віддає серію одразу, без окремого проходу", () => {
    recordWeeklyChecks([PAIR], seriesTo(WEEK_2), WEEK_2);
    const counts = recordAndCountChecks([PAIR], seriesTo(WEEK_3), WEEK_3);
    expect(counts.get(pairHistoryKey(PAIR.a, PAIR.b))).toBe(
      REQUIRED_CONSECUTIVE_CHECKS,
    );
  });

  it("перший тиждень тримає пару на першому ступені, другий її піднімає", () => {
    const key = pairHistoryKey(PAIR.a, PAIR.b);

    const week1 = recordAndCountChecks([PAIR], seriesTo(WEEK_1), WEEK_1);
    expect(gradeCrossModuleLink(STABLE_N, STRONG_R, week1.get(key))).toBe(1);

    const week2 = recordAndCountChecks([PAIR], seriesTo(WEEK_2), WEEK_2);
    expect(gradeCrossModuleLink(STABLE_N, STRONG_R, week2.get(key))).toBe(3);
  });

  it.each([
    ["не дата", "not-a-date"],
    ["неіснуючий місяць", "2026-13-40"],
    ["битий день в обʼєкті", { week: "2026-09-07", lastDay: "учора" }],
  ])("пошкоджений запис (%s) дає порожню історію, а не падіння", (_, bad) => {
    const key = pairHistoryKey(PAIR.a, PAIR.b);
    localStorage.setItem(KEY, JSON.stringify({ [key]: [bad] }));
    expect(readLinkCheckHistory()).toEqual({});
    const counts = recordAndCountChecks([PAIR], seriesTo(WEEK_2), WEEK_2);
    expect(counts.get(key)).toBe(1);
  });
});
