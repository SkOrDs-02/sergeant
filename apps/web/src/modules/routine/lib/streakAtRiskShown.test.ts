// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { streakAtRiskNotifyKey } from "@sergeant/routine-domain";
import {
  consumeStreakRiskUrlParam,
  installStreakAtRiskShownSync,
  isStreakAtRiskShown,
} from "./streakAtRiskShown";

const DAY = "2026-11-29";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
  window.history.replaceState(null, "", "/");
});

describe("повідомлення воркера", () => {
  it("ставить мітку дня й відписується", () => {
    const target = new EventTarget();
    Object.defineProperty(navigator, "serviceWorker", {
      value: target,
      configurable: true,
    });
    const off = installStreakAtRiskShownSync();
    target.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "ROUTINE_STREAK_RISK_SHOWN", data: { dayKey: DAY } },
      }),
    );
    expect(isStreakAtRiskShown(DAY)).toBe(true);
    expect(localStorage.getItem(streakAtRiskNotifyKey(DAY))).toBe("1");

    localStorage.clear();
    off();
    target.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "ROUTINE_STREAK_RISK_SHOWN", data: { dayKey: DAY } },
      }),
    );
    expect(isStreakAtRiskShown(DAY)).toBe(false);
  });

  it("чужі повідомлення мітки не ставлять", () => {
    const target = new EventTarget();
    Object.defineProperty(navigator, "serviceWorker", {
      value: target,
      configurable: true,
    });
    const off = installStreakAtRiskShownSync();
    target.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "OPEN_MODULE", module: "routine" },
      }),
    );
    expect(isStreakAtRiskShown(DAY)).toBe(false);
    off();
  });
});

describe("параметр URL кліку", () => {
  it("ставить мітку й знімає параметр, лишаючи решту адреси", () => {
    window.history.replaceState(
      null,
      "",
      `/routine/today?a=1&streakRiskShown=${DAY}#top`,
    );
    consumeStreakRiskUrlParam();
    expect(isStreakAtRiskShown(DAY)).toBe(true);
    expect(window.location.pathname + window.location.search).toBe(
      "/routine/today?a=1",
    );
    expect(window.location.hash).toBe("#top");
  });

  it("без параметра нічого не робить", () => {
    window.history.replaceState(null, "", "/routine/today");
    consumeStreakRiskUrlParam();
    expect(localStorage.length).toBe(0);
  });
});
