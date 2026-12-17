// Фінансові дати за Києвом у тиждень переходу на літній/зимовий час (ADR-0078).
// TZ ставимо до першого `new Date(...)`: Node перечитує `process.env.TZ` на льоту.
process.env["TZ"] = "Europe/Kyiv";

import { describe, expect, it } from "vitest";

import { buildDebtOutFlows } from "./overview";
import {
  calculateGoalProgress,
  filterTransactionsForLimitPeriod,
} from "./budget";
import { calcForecast } from "../lib/forecastEngine";
import { fmtDate } from "../lib/formatting";

describe("finyk dates around DST (Europe/Kyiv)", () => {
  it("daysLeft боргу не стрибає на +1 через осінній перехід", () => {
    // 25.10.2026 12:00 Київ -> строк 26.10 (доба переходу 25.10 має 25 год)
    const now = new Date("2026-10-25T09:00:00Z");
    const flows = buildDebtOutFlows(
      [
        {
          id: "d1",
          name: "Борг",
          dueDate: "2026-10-26",
          amount: 1000,
          totalAmount: 1000,
        } as never,
      ],
      [],
      now,
    );
    expect(flows[0]!.daysLeft).toBe(1);
  });

  it("ліміт бачить транзакцію з мілісекундним time", () => {
    const now = new Date("2026-06-15T09:00:00Z");
    const ms = new Date("2026-06-10T09:00:00Z").getTime();
    const out = filterTransactionsForLimitPeriod(
      [{ time: ms }],
      { period: "month" } as never,
      now,
    );
    expect(out).toHaveLength(1);
  });

  it("прогноз бачить транзакцію з мілісекундним time", () => {
    const today = new Date("2026-06-15T09:00:00Z");
    const ms = new Date("2026-06-10T09:00:00Z").getTime();
    const out = calcForecast(
      [{ id: "t1", time: ms, amount: -10000 }],
      [{ categoryId: "food", limit: 1000 }],
      today,
      { t1: "food" },
    );
    expect(out[0]!.spent).toBe(100);
  });

  it("ціль: уночі за Києвом дедлайн завтра = 1 день", () => {
    // 15.06 01:00 Київ (22:00Z 14.06); дедлайн 16.06
    const now = new Date("2026-06-14T22:00:00Z");
    const p = calculateGoalProgress(
      { targetAmount: 1000, savedAmount: 0, targetDate: "2026-06-16" } as never,
      now,
    );
    expect(p.daysLeft).toBe(1);
  });

  it("ціль: наступного ранку за Києвом після дедлайну днів < 0", () => {
    // 17.06 01:00 Київ, дедлайн 16.06
    const now = new Date("2026-06-16T22:00:00Z");
    const p = calculateGoalProgress(
      { targetAmount: 1000, savedAmount: 0, targetDate: "2026-06-16" } as never,
      now,
    );
    expect(p.daysLeft).toBe(-1);
  });

  it("fmtDate: «Вчора» о 00:30 після весняного переходу", () => {
    const realNow = Date.now;
    // 30.03.2026 00:30 Київ (UTC+3), доба переходу 29.03 мала 23 год
    Date.now = () => new Date("2026-03-29T21:30:00Z").getTime();
    try {
      const ts = new Date("2026-03-29T09:00:00Z").getTime() / 1000; // 29.03 12:00 Київ
      expect(fmtDate(ts)).toMatch(/^Вчора/);
    } finally {
      Date.now = realNow;
    }
  });
});
