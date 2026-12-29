/**
 * Привʼязані операції й «Відкладено за місяць» (спека
 * `docs/work/specs/finyk-savings-assets.md`).
 * Status: Active.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeFinykBackup } from "../../backup.js";

import { buildFinykExcludedTxIds } from "../../lib/metrics.js";
import {
  assetIncomeTxIds,
  assetLinkByTxId,
  assetTransferTxIds,
  computeMonthlySaved,
  contributionMerchantIndex,
  fxRateFromAmounts,
  jarNetMinor,
} from "./savings.js";
import type { ManualAsset } from "./types.js";

const deposit: ManualAsset = {
  id: "dep",
  name: "Депозит",
  amount: 0,
  currency: "UAH",
  kind: "deposit",
  events: [
    {
      id: "1",
      type: "contribution",
      date: "2026-03-05",
      amountMinor: 500_000,
      txId: "tx-in",
    },
    {
      id: "2",
      type: "income",
      date: "2026-03-20",
      amountMinor: 3_000,
      txId: "tx-coupon",
    },
    {
      id: "3",
      type: "withdrawal",
      date: "2026-03-25",
      amountMinor: 100_000,
      txId: "tx-out",
    },
    { id: "4", type: "contribution", date: "2026-02-28", amountMinor: 999_999 },
  ],
};

const usdOvdp: ManualAsset = {
  id: "ovdp",
  name: "ОВДП $",
  amount: 0,
  currency: "USD",
  kind: "ovdp",
  fxRate: { uahPerUnit: 44, asOf: "2026-03-20" },
  events: [
    {
      id: "5",
      type: "contribution",
      date: "2026-03-10",
      amountMinor: 100_000,
      txId: "tx-usd",
      fxRate: { uahPerUnit: 41.5, asOf: "2026-03-10" },
    },
  ],
};

describe("привʼязані операції", () => {
  it("внески й повернення — перекази, виплата доходу — ні", () => {
    expect([...assetTransferTxIds([deposit, usdOvdp])].sort()).toEqual([
      "tx-in",
      "tx-out",
      "tx-usd",
    ]);
    expect([...assetIncomeTxIds([deposit])]).toEqual(["tx-coupon"]);
    expect(assetLinkByTxId([deposit]).get("tx-coupon")).toEqual({
      assetId: "dep",
      type: "income",
    });
  });

  it("excluded-set статистики бере внески й повернення, але не дохід", () => {
    const excluded = buildFinykExcludedTxIds({
      assetTransferTxIds: assetTransferTxIds([deposit]),
    });
    expect(excluded.has("tx-in")).toBe(true);
    expect(excluded.has("tx-out")).toBe(true);
    expect(excluded.has("tx-coupon")).toBe(false);
  });
});

describe("підказки про внески за отримувачем", () => {
  function assetWithContribution(id: string, date: string): ManualAsset {
    return {
      ...deposit,
      id,
      events: [
        {
          id: `event-${id}`,
          type: "contribution",
          date,
          amountMinor: 100,
          merchantKey: "broker",
        },
      ],
    };
  }

  it("вибирає найсвіжіший внесок незалежно від порядку активів", () => {
    const previous = assetWithContribution("previous", "2026-03-03");
    const newest = assetWithContribution("newest", "2026-03-13");
    const closed = {
      ...assetWithContribution("closed", "2026-03-23"),
      status: "closed" as const,
    };
    expect([
      ...contributionMerchantIndex([newest, closed, deposit, previous]),
    ]).toEqual([["broker", "newest"]]);
    expect([...contributionMerchantIndex([previous, newest])]).toEqual([
      ["broker", "newest"],
    ]);
  });

  it("пропускає пошкоджені події зі старих знімків", () => {
    const corrupt = {
      ...deposit,
      events: [null, {}, { id: "t", date: "2026-03-23", type: "pending" }],
    };
    const stored = [null, { ...deposit, events: {} }, corrupt, deposit];
    expect([...assetTransferTxIds(stored)]).toEqual(["tx-in", "tx-out"]);
    expect([...contributionMerchantIndex(stored)]).toEqual([]);
  });

  it.each(["not-a-day", "2026-09-31"])(
    "після відновлення обирає останній внесок попри некоректну дату %s",
    (date) => {
      const previous = assetWithContribution("previous", "2026-03-03");
      const newest = assetWithContribution("newest", "2026-03-13");
      const invalid = assetWithContribution("invalid", date);
      const fromBackup = normalizeFinykBackup(
        JSON.parse(
          JSON.stringify({ manualAssets: [previous, newest, invalid] }),
        ),
      ).manualAssets;

      expect(fromBackup).toEqual([previous, newest, invalid]);
      expect([
        ...contributionMerchantIndex(fromBackup as ManualAsset[]),
      ]).toEqual([["broker", "newest"]]);
    },
  );
});

describe("«Відкладено за місяць»", () => {
  const jarIds = ["jar-1"];
  const t = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
  const jarTxs = [
    { accountId: "jar-1", amount: 200_000, time: t("2026-03-03T12:00:00") },
    { accountId: "jar-1", amount: -50_000, time: t("2026-03-15T12:00:00") },
    { accountId: "jar-1", amount: 70_000, time: t("2026-04-01T12:00:00") },
    { accountId: "card", amount: -999, time: t("2026-03-15T12:00:00") },
  ];

  it("внески − повернення + чисте поповнення банок, за курсом події", () => {
    const saved = computeMonthlySaved({
      assets: [deposit, usdOvdp],
      from: "2026-03-01",
      to: "2026-04-01",
      jarTransactions: jarTxs,
      jarAccountIds: jarIds,
    });
    // Депозит: 5 000 − 1 000 = 4 000 грн; ОВДП: 1 000 $ × 41,5 = 41 500 грн.
    expect(saved.assetsMinor).toBe(400_000 + 4_150_000);
    expect(saved.jarsMinor).toBe(150_000);
    expect(saved.totalMinor).toBe(4_700_000);
    expect(saved.byAsset).toEqual([
      { assetId: "dep", name: "Депозит", minor: 400_000 },
      { assetId: "ovdp", name: "ОВДП $", minor: 4_150_000 },
    ]);
    expect(saved.noRateEventCount).toBe(0);
  });

  it("повернення, яким закрито актив, зменшує свій місяць", () => {
    const closed: ManualAsset = {
      ...deposit,
      status: "closed",
      events: [
        {
          id: "9",
          type: "withdrawal",
          date: "2026-05-10",
          amountMinor: 600_000,
        },
      ],
    };
    const saved = computeMonthlySaved({
      assets: [closed],
      from: "2026-05-01",
      to: "2026-06-01",
    });
    expect(saved.totalMinor).toBe(-600_000);
  });

  it("банки поза вікном і чужі рахунки не входять", () => {
    expect(jarNetMinor(jarTxs, jarIds, "2026-04-01", "2026-05-01")).toBe(
      70_000,
    );
    expect(jarNetMinor(jarTxs, [], "2026-03-01", "2026-04-01")).toBe(0);
  });
});

describe("«Відкладено за місяць»: курс дня внеску", () => {
  const WINDOW = { from: "2026-03-01", to: "2026-04-01" };
  const usd = (
    assetRate: number | null,
    events: ManualAsset["events"],
  ): ManualAsset => ({
    id: "usd",
    name: "Долари",
    amount: 0,
    currency: "USD",
    kind: "fund",
    fxRate:
      assetRate === null ? null : { uahPerUnit: assetRate, asOf: "2026-03-31" },
    events,
  });
  const contribution = {
    id: "c",
    type: "contribution" as const,
    date: "2026-03-10",
    amountMinor: 10_000,
    fxRate: { uahPerUnit: 41, asOf: "2026-03-10" },
  };

  it("100 $ за курсом 41 дають 4 100 грн за будь-якого курсу активу", () => {
    const totals = [39, 41, 45, null].map(
      (assetRate) =>
        computeMonthlySaved({
          assets: [usd(assetRate, [contribution])],
          ...WINDOW,
        }).totalMinor,
    );
    expect(totals).toEqual([410_000, 410_000, 410_000, 410_000]);
  });

  it("внесок без курсу не рахується навіть за курсу активу, і його названо", () => {
    const { fxRate: _dropped, ...bare } = contribution;
    const saved = computeMonthlySaved({
      assets: [usd(41, [bare, { ...contribution, id: "c2" }])],
      ...WINDOW,
    });
    expect(saved.totalMinor).toBe(410_000);
    expect(saved.noRateEventCount).toBe(1);
  });

  it("непридатний курс події це подія без курсу", () => {
    for (const bad of [0, -41, Number.NaN, Infinity, "41,5"]) {
      const event = {
        ...contribution,
        fxRate: { uahPerUnit: bad as number, asOf: "2026-03-10" },
      };
      const saved = computeMonthlySaved({
        assets: [usd(41, [event])],
        ...WINDOW,
      });
      expect(saved.totalMinor).toBe(0);
      expect(saved.noRateEventCount).toBe(1);
    }
  });

  it("повернення рахується за курсом дня повернення", () => {
    const withdrawal = {
      id: "w",
      type: "withdrawal" as const,
      date: "2026-03-20",
      amountMinor: 5_000,
      fxRate: { uahPerUnit: 43, asOf: "2026-03-20" },
    };
    expect(
      computeMonthlySaved({ assets: [usd(41, [withdrawal])], ...WINDOW })
        .totalMinor,
    ).toBe(-215_000);
  });

  it("гривневий актив курсу не потребує", () => {
    const saved = computeMonthlySaved({
      assets: [deposit],
      ...WINDOW,
    });
    expect(saved.totalMinor).toBe(400_000);
    expect(saved.noRateEventCount).toBe(0);
  });

  it("курс із цілих сум повертає рівно ту саму гривневу суму", () => {
    const back = (uahMinor: number, assetMinor: number) =>
      Math.round(
        assetMinor *
          (fxRateFromAmounts(uahMinor, assetMinor, "2026-03-10")?.uahPerUnit ??
            Number.NaN),
      );
    expect(back(4_150_000, 100_000)).toBe(4_150_000);
    expect(back(4_150_037, 99_871)).toBe(4_150_037);
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000_000_000 }),
        fc.integer({ min: 1, max: 100_000_000_000 }),
        (uahMinor, assetMinor) => back(uahMinor, assetMinor) === uahMinor,
      ),
    );
  });

  it("курс із нульової чи відʼємної суми не виводиться", () => {
    expect(fxRateFromAmounts(4_150_000, 0, "2026-03-10")).toBeNull();
    expect(fxRateFromAmounts(0, 100_000, "2026-03-10")).toBeNull();
    expect(fxRateFromAmounts(-1, 100_000, "2026-03-10")).toBeNull();
    expect(fxRateFromAmounts(4_150_000, 100_000, "2026-03-10")).toEqual({
      uahPerUnit: 41.5,
      asOf: "2026-03-10",
    });
  });
});
