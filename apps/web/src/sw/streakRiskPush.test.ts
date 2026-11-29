import { describe, expect, it } from "vitest";
import { streakAtRiskNotifyKey } from "@sergeant/routine-domain";
import {
  ROUTINE_STREAK_RISK_SHOWN,
  buildStreakRiskShownMessage,
  parseStreakRiskShownMessage,
  streakRiskDayFromSearch,
  streakRiskDayFromTag,
  withStreakRiskParam,
} from "./streakRiskPush";

describe("streakRiskDayFromTag", () => {
  it("префікс збігається з ключем домену (дедуп вкладки й сервера)", () => {
    expect(streakRiskDayFromTag(streakAtRiskNotifyKey("2026-11-29"))).toBe(
      "2026-11-29",
    );
  });

  it("чужі tag-и й зіпсований день не вважаються push-ем про серію", () => {
    expect(
      streakRiskDayFromTag("routine_notify_h1_20:00_2026-11-29"),
    ).toBeNull();
    expect(streakRiskDayFromTag("routine_notify_streak_risk_")).toBeNull();
    expect(streakRiskDayFromTag("routine_notify_streak_risk_x")).toBeNull();
    expect(streakRiskDayFromTag(undefined)).toBeNull();
    expect(streakRiskDayFromTag(42)).toBeNull();
  });
});

describe("повідомлення воркер → вкладка", () => {
  it("round-trip", () => {
    const msg = buildStreakRiskShownMessage("2026-11-29");
    expect(msg.type).toBe(ROUTINE_STREAK_RISK_SHOWN);
    expect(parseStreakRiskShownMessage(msg)).toBe("2026-11-29");
  });

  it("ігнорує чужі й зіпсовані повідомлення", () => {
    expect(parseStreakRiskShownMessage(null)).toBeNull();
    expect(parseStreakRiskShownMessage({ type: "OPEN_MODULE" })).toBeNull();
    expect(
      parseStreakRiskShownMessage({
        type: ROUTINE_STREAK_RISK_SHOWN,
        data: { dayKey: "завтра" },
      }),
    ).toBeNull();
  });
});

describe("параметр URL кліку", () => {
  it("додається до шляху без і з query та hash", () => {
    expect(withStreakRiskParam("/routine/today", "2026-11-29")).toBe(
      "/routine/today?streakRiskShown=2026-11-29",
    );
    expect(withStreakRiskParam("/routine/today?a=1#x", "2026-11-29")).toBe(
      "/routine/today?a=1&streakRiskShown=2026-11-29#x",
    );
  });

  it("читається назад із location.search", () => {
    expect(streakRiskDayFromSearch("?streakRiskShown=2026-11-29")).toBe(
      "2026-11-29",
    );
    expect(streakRiskDayFromSearch("?streakRiskShown=oops")).toBeNull();
    expect(streakRiskDayFromSearch("")).toBeNull();
  });
});
