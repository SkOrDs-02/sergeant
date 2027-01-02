import { describe, expect, it } from "vitest";

import { buildAssetInflowSchedule } from "./inflowSchedule.js";
import type { ManualAsset } from "./types.js";
import { depositValueMinor, ovdpLots, ovdpValueMinor } from "./valuation.js";

const ovdp = (
  events: ManualAsset["events"],
  extra: Partial<ManualAsset> = {},
): ManualAsset => ({
  id: "o1",
  name: "ОВДП",
  amount: 0,
  currency: "UAH",
  kind: "ovdp",
  ovdp: {
    nominalMinor: 100_000,
    couponRatePct: 16,
    couponsPerYear: 2,
    maturityDate: "2027-01-01",
    taxPct: 0,
  },
  events,
  ...extra,
});

const buy = {
  id: "e1",
  type: "contribution" as const,
  date: "2026-01-01",
  amountMinor: 1_000_000,
  count: 10,
};

const held = (a: ManualAsset, today: string) =>
  ovdpLots(a, today).reduce((n, l) => n + l.count, 0);

describe("ОВДП: повернення без кількості", () => {
  it("повне повернення 10 500 ₴ за 10 облігацій обнуляє вартість", () => {
    const a = ovdp([
      buy,
      {
        id: "e2",
        type: "withdrawal",
        date: "2026-03-01",
        amountMinor: 1_050_000,
      },
    ]);
    expect(held(a, "2026-03-02")).toBe(0);
    expect(ovdpValueMinor(a, "2026-03-02")).toBe(0);
  });

  it("часткове повернення: кількість із суми за поточною вартістю облігації", () => {
    const a = ovdp([
      buy,
      {
        id: "e2",
        type: "withdrawal",
        date: "2026-03-01",
        amountMinor: 410_000,
      },
    ]);
    expect(held(a, "2026-03-02")).toBe(6);
    const full = ovdp([buy]);
    expect(ovdpValueMinor(a, "2026-03-02")).toBeLessThan(
      ovdpValueMinor(full, "2026-03-02"),
    );
    expect(ovdpValueMinor(a, "2026-03-02")).toBeGreaterThan(550_000);
  });

  it("явна кількість має пріоритет; нульова сума й відсутній номінал нічого не знімають", () => {
    const explicit = ovdp([
      buy,
      {
        id: "e2",
        type: "withdrawal",
        date: "2026-03-01",
        amountMinor: 999_999_999,
        count: 3,
      },
    ]);
    expect(held(explicit, "2026-03-02")).toBe(7);
    const zero = ovdp([
      buy,
      { id: "e2", type: "withdrawal", date: "2026-03-01", amountMinor: 0 },
    ]);
    expect(held(zero, "2026-03-02")).toBe(10);
    const noNominal = ovdp(
      [
        { ...buy, count: 10 },
        {
          id: "e2",
          type: "withdrawal",
          date: "2026-03-01",
          amountMinor: 400_000,
        },
      ],
      {
        ovdp: {
          nominalMinor: 0,
          couponRatePct: 16,
          couponsPerYear: 2,
          maturityDate: "2027-01-01",
          taxPct: 0,
        },
      },
    );
    expect(held(noNominal, "2026-03-02")).toBe(10);
  });
});

describe("buildAssetInflowSchedule", () => {
  const today = new Date(2026, 2, 1); // 1 березня 2026, локальний день

  it("ОВДП: купони й повернення номіналу у формі FinykFlow з напрямом +", () => {
    const flows = buildAssetInflowSchedule([ovdp([buy])], today);
    expect(flows.map((f) => [f.kind, f.dueDayKey, f.amount])).toEqual([
      ["ovdp_coupon", "2026-07-01", 800],
      ["ovdp_coupon", "2027-01-01", 800],
      ["ovdp_principal", "2027-01-01", 10_000],
    ]);
    expect(flows[0]).toMatchObject({
      sign: "+",
      currency: "₴",
      daysLeft: 122,
      assetId: "o1",
    });
    expect(flows[0]?.dueDate.getMonth()).toBe(6);
  });

  it("продана частина не дає купонів; закритий актив і актив без облігацій пропускаються", () => {
    const sold = ovdp([
      buy,
      {
        id: "e2",
        type: "withdrawal",
        date: "2026-02-01",
        amountMinor: 1_000_000,
        count: 10,
      },
    ]);
    expect(buildAssetInflowSchedule([sold], today)).toEqual([]);
    expect(
      buildAssetInflowSchedule([ovdp([buy], { status: "closed" })], today),
    ).toEqual([]);
  });

  it("депозит: вартість на кінець строку з відсотками", () => {
    const dep: ManualAsset = {
      id: "d1",
      name: "Депозит",
      amount: 0,
      currency: "UAH",
      kind: "deposit",
      deposit: {
        ratePct: 12,
        startDate: "2026-01-01",
        endDate: "2026-07-01",
        capitalization: "end",
        taxPct: 0,
      },
      events: [buy],
    };
    const [flow] = buildAssetInflowSchedule([dep], today);
    const value = depositValueMinor(dep, "2026-07-01");
    expect(value).toBeGreaterThan(1_000_000);
    expect(flow).toMatchObject({
      kind: "deposit_end",
      dueDayKey: "2026-07-01",
      amount: value / 100,
    });
  });

  it("валютний актив: за курсом активу, без курсу пропускається; вже минулі дати не входять", () => {
    const usd = ovdp([buy], {
      currency: "USD",
      fxRate: { uahPerUnit: 40, asOf: "2026-02-01" },
    });
    const [coupon] = buildAssetInflowSchedule([usd], today);
    expect(coupon?.amount).toBe(32_000);
    expect(coupon?.sourceAmountMinor).toBe(80_000);
    expect(
      buildAssetInflowSchedule([ovdp([buy], { currency: "USD" })], today),
    ).toEqual([]);
    expect(
      buildAssetInflowSchedule([ovdp([buy])], new Date(2027, 0, 1)),
    ).toEqual([]);
    expect(buildAssetInflowSchedule(null, today)).toEqual([]);
  });

  it("залишає погашення, якщо в старому записі немає ставки купона", () => {
    const incomplete = ovdp([buy], {
      name: "",
      ovdp: {
        nominalMinor: 100_000,
        couponsPerYear: 2,
        maturityDate: "2027-01-01",
        taxPct: 0,
      } as NonNullable<ManualAsset["ovdp"]>,
    });

    const flows = buildAssetInflowSchedule([incomplete], today);

    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({
      kind: "ovdp_principal",
      dueDayKey: "2027-01-01",
      name: null,
      amount: 10_000,
      sourceAmountMinor: 1_000_000,
    });
  });

  it("відкидає потоки, сума яких переповнюється після конвертації", () => {
    const overflow = ovdp([buy], {
      currency: "USD",
      fxRate: { uahPerUnit: Number.MAX_VALUE, asOf: "2026-02-01" },
    });

    expect(buildAssetInflowSchedule([overflow], today)).toEqual([]);
  });

  it("показує лише майбутній депозит із реальною сумою й датою", () => {
    const deposit = (
      id: string,
      endDate: string | undefined,
      events: ManualAsset["events"] = [buy],
    ): ManualAsset => ({
      id,
      name: "Депозит",
      amount: 0,
      currency: "UAH",
      kind: "deposit",
      deposit: {
        ratePct: 12,
        startDate: "2026-01-01",
        endDate,
        capitalization: "payout",
        taxPct: 0,
      },
      events,
    });

    const flows = buildAssetInflowSchedule(
      [
        deposit("undated", undefined),
        deposit("impossible", "2026-04-31"),
        deposit("today", "2026-03-01"),
        deposit("empty", "2026-03-02", []),
        deposit("future", "2026-03-02"),
      ],
      today,
    );

    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({
      kind: "deposit_end",
      assetId: "future",
      amount: 10_000,
      dueDayKey: "2026-03-02",
      daysLeft: 1,
    });
  });
});
