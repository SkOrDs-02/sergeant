import { describe, expect, it } from "vitest";
import type { DailySeries } from "../lib/chatActions/crossActions/dailySeries";
import { newcomerLinkProgressFromSeries } from "./newcomerLinkProgress";

function series(raw: DailySeries["raw"], days: string[]): DailySeries {
  return {
    from: days[0] ?? "",
    to: days[days.length - 1] ?? "",
    days,
    raw,
    metrics: Object.keys(raw) as DailySeries["metrics"],
  };
}

const DAYS = ["2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];

describe("newcomerLinkProgressFromSeries", () => {
  it("спільні дні — найближча до порога крос-модульна пара; звʼязку ще немає", () => {
    const progress = newcomerLinkProgressFromSeries(
      series(
        {
          spending: [100, 200, undefined, 300],
          kcal: [1800, 2000, 2100, 1900],
        },
        DAYS,
      ),
    );
    expect(progress).toEqual({ sharedDays: 3, linkFound: false });
  });

  it("помітна пара всередині одного модуля звʼязком між сферами не є", () => {
    const mixed = [5, 1, 8, 3, 10, 2, 7, 4, 9, 6];
    const days = mixed.map((_, i) => `2026-11-${10 + i}`);
    const raw = { workout_volume: mixed, wellbeing: mixed };
    expect(newcomerLinkProgressFromSeries(series(raw, days)).linkFound).toBe(
      false,
    );
    expect(
      newcomerLinkProgressFromSeries(
        series({ habit_rate: mixed, wellbeing: mixed }, days),
      ).linkFound,
    ).toBe(true);
  });

  it("сьогоднішній запис рухає лічильник одразу", () => {
    const s = series({ spending: [1, 2, 3, 4], kcal: [1, 2, 3, 4] }, DAYS);
    expect(
      newcomerLinkProgressFromSeries({ ...s, openDay: DAYS[3]! }).sharedDays,
    ).toBe(4);
  });

  it("порожні ряди: нуль днів", () => {
    expect(newcomerLinkProgressFromSeries(series({}, DAYS))).toEqual({
      sharedDays: 0,
      linkFound: false,
    });
  });
});
