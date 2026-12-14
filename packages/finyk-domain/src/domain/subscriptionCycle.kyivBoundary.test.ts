// Межа циклу підписки рахується за київським календарем, а не за поясом
// пристрою (ADR-0078: фінансові періоди за Києвом). Node перечитує
// `process.env.TZ` на льоту, тож пояс міняється перед кожним тестом; у
// worker-потоці (Stryker) зміна ігнорується, і тести там не мають сенсу.
import { isMainThread } from "node:worker_threads";

import { afterAll, describe, expect, it } from "vitest";

import { getSubscriptionDueDate, subscriptionCycle } from "./flowSchedule.js";

const ORIGINAL_TZ = process.env["TZ"];
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env["TZ"];
  else process.env["TZ"] = ORIGINAL_TZ;
});

// Цикл 17 листопада -> 17 грудня 2026 (30 днів). Київські опівночі:
// 16.11 22:00 UTC і 16.12 22:00 UTC, середина = 01.12 22:00 UTC, тобто
// рівно початок 2 грудня за Києвом.
const NOW = new Date(Date.UTC(2026, 11, 10, 12)); // 10 грудня, Київ
const BOUNDARY_MS = Date.UTC(2026, 11, 1, 22);
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

describe.runIf(isMainThread)("subscriptionCycle × пояс пристрою", () => {
  it.each(["Europe/Kyiv", "America/New_York", "Asia/Tokyo", "UTC"])(
    "%s: межа циклу — середина між київськими днями списання",
    (tz) => {
      process.env["TZ"] = tz;
      expect(subscriptionCycle(17, NOW).closesFromMs).toBe(BOUNDARY_MS);
    },
  );

  it("Нью-Йорк: списання 2 грудня о 03:00 за Києвом закриває цикл", () => {
    process.env["TZ"] = "America/New_York";
    const chargeSec = (BOUNDARY_MS + 3 * 3_600_000) / 1000;
    expect(ymd(getSubscriptionDueDate(17, NOW, chargeSec))).toEqual([
      2027, 1, 17,
    ]);
  });

  it("Токіо: списання 1 грудня о 20:00 за Києвом ще належить минулому циклу", () => {
    process.env["TZ"] = "Asia/Tokyo";
    const chargeSec = (BOUNDARY_MS - 4 * 3_600_000) / 1000;
    expect(ymd(getSubscriptionDueDate(17, NOW, chargeSec))).toEqual([
      2026, 12, 17,
    ]);
  });
});
