/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";

import type { DailySeries } from "../lib/chatActions/crossActions/dailySeries";
import type { NotablePair } from "./digestCorrelations";
import { shiftDayKey } from "./digestCorrelations";
import { lastActiveDay, quietLinks, recordNotableLinks } from "./quietLinks";

const DAYS = Array.from(
  { length: 20 },
  (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`,
);

function series(kcalUntil: number, workoutsUntil: number): DailySeries {
  return {
    from: DAYS[0]!,
    to: DAYS[DAYS.length - 1]!,
    days: DAYS,
    metrics: ["kcal", "workout_volume"],
    raw: {
      // `kcal`: відсутність = «не виміряно», тож мовчання це `undefined`.
      kcal: DAYS.map((_, i) => (i < kcalUntil ? 2000 : undefined)),
      // `workout_volume`: відсутність = справжній нуль, тож мовчання це нулі.
      workout_volume: DAYS.map((_, i) => (i < workoutsUntil ? 1 : 0)),
    },
  };
}

const PAIR: NotablePair = {
  a: "workout_volume",
  b: "kcal",
  phrase: "коли обсяг тренувань був більшим, калорій записано більше",
  n: 12,
  r: 0.6,
  weakest: { n: 12, r: 0.6 },
};

const NONE = { notable: [], unsteady: [] };

describe("F-5: звʼязок, чий модуль замовк", () => {
  beforeEach(() => localStorage.clear());

  it("останній день із записом не рахує структурні нулі записом", () => {
    const s = series(20, 5);
    expect(lastActiveDay(s, "kcal")).toBe("2026-09-20");
    expect(lastActiveDay(s, "workout_volume")).toBe("2026-09-05");
  });

  it("зниклий звʼязок пояснює, який модуль мовчить і з якого дня", () => {
    const remembered = recordNotableLinks([PAIR], "2026-09-10");
    expect(quietLinks(series(20, 5), NONE, remembered)).toEqual([
      {
        reason: "module-silent",
        phrase: PAIR.phrase,
        module: "fizruk",
        since: "2026-09-05",
      },
    ]);
  });

  it("звʼязок, що ослаб при живих обох модулях, два тижні називає себе", () => {
    const remembered = (seenOn: string) => recordNotableLinks([PAIR], seenOn);
    const live = series(20, 20);
    expect(
      quietLinks(live, NONE, remembered(shiftDayKey(live.to, -14))),
    ).toEqual([{ reason: "faded", phrase: PAIR.phrase }]);
    expect(
      quietLinks(live, NONE, remembered(shiftDayKey(live.to, -15))),
    ).toEqual([]);
  });

  it("поки звʼязок помітний, пояснення немає", () => {
    const remembered = recordNotableLinks([PAIR], "2026-09-20");
    expect(
      quietLinks(series(20, 5), { notable: [PAIR], unsteady: [] }, remembered),
    ).toEqual([]);
  });

  it("пара з метрикою, якої нема в рядах, не пояснюється", () => {
    const remembered = recordNotableLinks(
      [{ ...PAIR, a: "retired_metric" as never }],
      "2026-09-10",
    );
    expect(quietLinks(series(20, 5), NONE, remembered)).toEqual([]);
  });

  it("звʼязок, що не витримав перевірок на днях їжі, пояснюється, навіть зі старою фразою", () => {
    const remembered = recordNotableLinks(
      [{ ...PAIR, phrase: "у дні тренувань ти їси більше" }],
      "2026-09-10",
    );
    expect(
      quietLinks(
        series(20, 20),
        { notable: [], unsteady: [{ a: "workout_volume", b: "kcal" }] },
        remembered,
      ),
    ).toEqual([{ reason: "unsteady", a: "workout_volume", b: "kcal" }]);
    expect(
      quietLinks(
        series(20, 20),
        { notable: [], unsteady: [{ a: "workout_volume", b: "kcal" }] },
        {},
      ),
    ).toEqual([]);
  });

  it("стара фраза зі словом «їси» не показується", () => {
    const remembered = recordNotableLinks(
      [{ ...PAIR, phrase: "у дні тренувань ти їси більше" }],
      "2026-09-10",
    );
    expect(quietLinks(series(20, 5), NONE, remembered)).toEqual([]);
  });

  it("звʼязок, бачений раніше за вікно аналізу, забувається", () => {
    recordNotableLinks([PAIR], "2026-06-01");
    expect(recordNotableLinks([], "2026-09-20")).toEqual({});
  });
});
