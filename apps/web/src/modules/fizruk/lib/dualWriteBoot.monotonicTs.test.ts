import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetFizrukDualWriteBootForTests,
  monotonicClientTs,
} from "./dualWriteBoot";

describe("monotonicClientTs", () => {
  beforeEach(() => __resetFizrukDualWriteBootForTests());

  it("серія записів в одному тіку дає строго зростаючі мітки", () => {
    const now = Date.parse("2026-11-29T10:00:00.000Z");
    const stamps = Array.from({ length: 5 }, () => monotonicClientTs(now));
    expect(new Set(stamps).size).toBe(5);
    expect([...stamps].sort()).toEqual(stamps);
    expect(stamps[0]).toBe("2026-11-29T10:00:00.000Z");
    expect(stamps[4]).toBe("2026-11-29T10:00:00.004Z");
  });

  it("повертається до реального часу, коли він випередив лічильник", () => {
    const t = Date.parse("2026-11-29T10:00:00.000Z");
    monotonicClientTs(t);
    monotonicClientTs(t);
    expect(monotonicClientTs(t + 1000)).toBe("2026-11-29T10:00:01.000Z");
  });

  it("годинник, що пішов назад, не повертає менших міток", () => {
    const t = Date.parse("2026-11-29T10:00:00.000Z");
    const a = monotonicClientTs(t);
    const b = monotonicClientTs(t - 5000);
    expect(b > a).toBe(true);
  });
});
