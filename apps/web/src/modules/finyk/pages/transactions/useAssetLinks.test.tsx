// @vitest-environment jsdom
/**
 * Привʼязка операцій до рахунків-активів і пропозиції «Схоже на внесок у …»
 * (спека `docs/work/specs/finyk-savings-assets.md`).
 */
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computeMonthlySaved } from "@sergeant/finyk-domain/domain/assets/savings";
import { FINYK_ASSET_LINK_SUGGESTION_REJECTED_TX_KEY } from "@sergeant/finyk-domain/storage-keys";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import type { ManualAsset } from "../../hooks/useStorage";
import {
  markStorageBooting,
  markStorageReady,
} from "../../../../core/db/storageReady";
import { useAssetLinks } from "./useAssetLinks";

function tx(id: string, amount: number, description: string): Transaction {
  return {
    id,
    amount,
    description,
    time: Math.floor(new Date("2026-03-05T10:00:00").getTime() / 1000),
    date: "2026-03-05",
    categoryId: "other",
    type: amount < 0 ? "expense" : "income",
    source: "mono",
    mcc: 0,
    accountId: "card",
    manual: false,
    _source: "monobank",
    _accountId: "card",
    _manual: false,
  };
}

const deposit: ManualAsset = {
  id: "dep",
  name: "Депозит",
  amount: 0,
  currency: "UAH",
  kind: "deposit",
  status: "active",
  events: [],
};
const fund: ManualAsset = {
  id: "fund",
  name: "Інжур",
  amount: 0,
  currency: "UAH",
  kind: "fund",
  status: "active",
  events: [],
};

function setup(
  activeTx: Transaction[],
  initial = [deposit, fund],
  transferTxIds: ReadonlySet<string> = new Set(),
  visibility: Partial<
    Pick<
      Parameters<typeof useAssetLinks>[0],
      "hiddenTxIds" | "excludedTxIds" | "storageReady"
    >
  > = {},
) {
  const overrideCategory = vi.fn();
  const hook = renderHook(() => {
    const [assets, setAssets] = useState<ManualAsset[]>(initial);
    const links = useAssetLinks({
      storageReady: true,
      activeTx,
      hiddenTxIds: [],
      excludedTxIds: new Set(),
      transferTxIds,
      manualAssets: assets,
      setManualAssets: setAssets,
      overrideCategory,
      ...visibility,
    });
    return { assets, links };
  });
  return { hook, overrideCategory };
}

const eventsOf = (assets: ManualAsset[], id: string) =>
  (assets.find((a) => a.id === id)?.["events"] ?? []) as {
    type: string;
    txId?: string;
    amountMinor: number;
    merchantKey?: string;
  }[];

describe("useAssetLinks", () => {
  beforeEach(() => {
    localStorage.clear();
    markStorageReady();
  });

  it("показує інвестиційну підказку після прогріву зі зламаним списком відмов", () => {
    markStorageBooting();
    const { hook } = setup([tx("deposit", -100_000, "Відкриття депозиту")]);
    expect(hook.result.current.links.suggestions).toEqual([]);
    localStorage.setItem(
      FINYK_ASSET_LINK_SUGGESTION_REJECTED_TX_KEY,
      JSON.stringify({ invalid: true }),
    );

    act(() => markStorageReady());

    expect(
      hook.result.current.links.suggestions.map((item) => item.tx.id),
    ).toEqual(["deposit"]);
  });

  it("не плутає збережений рядок зі списком ідентифікаторів", () => {
    localStorage.setItem(
      FINYK_ASSET_LINK_SUGGESTION_REJECTED_TX_KEY,
      JSON.stringify("deposit"),
    );
    const { hook } = setup([tx("d", -100_000, "Відкриття депозиту")]);
    expect(
      hook.result.current.links.suggestions.map((item) => item.tx.id),
    ).toEqual(["d"]);
  });

  it("показує лише видимі банківські операції з ненульовою сумою", () => {
    const items = [
      tx("visible", -100_000, "Відкриття депозиту"),
      tx("hidden", -100_000, "Відкриття депозиту"),
      tx("excluded", -100_000, "Відкриття депозиту"),
      tx("zero", 0, "Відкриття депозиту"),
      { ...tx("manual", -100_000, "Відкриття депозиту"), manual: true },
    ];
    const { hook } = setup(items, [deposit], new Set(), {
      hiddenTxIds: ["hidden"],
      excludedTxIds: new Set(["excluded"]),
    });
    expect(
      hook.result.current.links.suggestions.map((item) => item.tx.id),
    ).toEqual(["visible"]);
  });

  it("привʼязує внесок до другого вибраного депозиту, пропускаючи закритий", () => {
    const debit = tx("debit", -100_000, "Відкриття депозиту");
    const closed: ManualAsset = { ...deposit, id: "closed", status: "closed" };
    const second = { ...deposit, id: "second" };
    const { hook } = setup([debit], [closed, deposit, second]);
    const [suggestion] = hook.result.current.links.suggestions;
    expect(suggestion?.assets.map((asset) => asset.id)).toEqual([
      "dep",
      "second",
    ]);

    act(() => hook.result.current.links.accept(suggestion!, "second"));

    expect(eventsOf(hook.result.current.assets, "dep")).toEqual([]);
    expect(eventsOf(hook.result.current.assets, "second")).toEqual([
      expect.objectContaining({ txId: "debit", type: "contribution" }),
    ]);
  });

  it("дозволяє відвʼязати стару операцію від закритого активу", () => {
    const debit = tx("debit", -100_000, "Внесок");
    const closed: ManualAsset = {
      ...deposit,
      status: "closed",
      events: [
        {
          id: "old",
          type: "contribution",
          date: "2026-03-05",
          amountMinor: 100_000,
          txId: debit.id,
        },
      ],
    };
    const { hook } = setup([debit], [closed]);
    const action = hook.result.current.links.linkFor(debit);
    expect(action?.assets).toEqual([]);
    expect(action?.current).toEqual({ assetId: "dep", type: "contribution" });

    act(() => action!.onUnlink());

    expect(eventsOf(hook.result.current.assets, "dep")).toEqual([]);
    expect(hook.result.current.links.linkFor(debit)).toBeUndefined();
  });

  it("внесок, перенос на інший актив і відвʼязка — одна операція в одному активі", () => {
    const t1 = tx("t1", -500_000, "Inzhur payment");
    const { hook } = setup([t1]);
    act(() =>
      hook.result.current.links
        .linkFor(t1)!
        .onLink("dep", "contribution", 500_000),
    );
    expect(eventsOf(hook.result.current.assets, "dep")).toEqual([
      expect.objectContaining({
        type: "contribution",
        txId: "t1",
        amountMinor: 500_000,
      }),
    ]);
    expect(hook.result.current.links.linkFor(t1)!.current).toEqual({
      assetId: "dep",
      type: "contribution",
    });

    act(() =>
      hook.result.current.links
        .linkFor(t1)!
        .onLink("fund", "contribution", 500_000),
    );
    expect(eventsOf(hook.result.current.assets, "dep")).toEqual([]);
    expect(eventsOf(hook.result.current.assets, "fund")).toHaveLength(1);

    act(() => hook.result.current.links.linkFor(t1)!.onUnlink());
    expect(eventsOf(hook.result.current.assets, "fund")).toEqual([]);
  });

  it("дохід з активу ставить категорію in_assets і знімає її при відвʼязці", () => {
    const coupon = tx("c1", 3_000, "Купон ОВДП");
    const { hook, overrideCategory } = setup([coupon]);
    act(() =>
      hook.result.current.links.linkFor(coupon)!.onLink("dep", "income", 3_000),
    );
    expect(overrideCategory).toHaveBeenLastCalledWith("c1", "in_assets");
    act(() => hook.result.current.links.linkFor(coupon)!.onUnlink());
    expect(overrideCategory).toHaveBeenLastCalledWith("c1", null);
  });

  it("пропонує наступне списання тому ж отримувачу; «Ні» не повертається", () => {
    const first = tx("t1", -500_000, "Inzhur payment");
    const second = tx("t2", -300_000, "Inzhur payment");
    const other = tx("t3", -9_900, "Сільпо");
    const { hook } = setup([first, second, other]);
    act(() =>
      hook.result.current.links
        .linkFor(first)!
        .onLink("fund", "contribution", 500_000),
    );
    const suggestions = hook.result.current.links.suggestions;
    expect(
      suggestions.map((s) => [s.tx.id, s.type, s.assets.map((a) => a.id)]),
    ).toEqual([["t2", "contribution", ["fund"]]]);

    act(() => hook.result.current.links.reject(suggestions[0]!));
    expect(hook.result.current.links.suggestions).toEqual([]);
    expect(
      JSON.parse(
        localStorage.getItem("finyk_asset_link_suggestion_rejected_tx_v1") ??
          "[]",
      ),
    ).toEqual(["t2"]);
  });

  it("поки сховище не прогріте, пропозицій немає (відмови ще не прочитані)", () => {
    markStorageBooting();
    const linked: ManualAsset = {
      ...fund,
      events: [
        {
          id: "e",
          type: "contribution",
          date: "2026-02-01",
          amountMinor: 1,
          txId: "old",
          merchantKey: "inzhur payment",
        },
      ],
    };
    const { hook } = setup(
      [tx("t2", -300_000, "Inzhur payment")],
      [deposit, linked],
    );
    expect(hook.result.current.links.suggestions).toEqual([]);
    act(() => markStorageReady());
    hook.rerender();
    expect(hook.result.current.links.suggestions).toHaveLength(1);
  });

  describe("інвестиційні сигнали (спека finyk-investment-suggestions)", () => {
    const ovdpEur: ManualAsset = {
      id: "ovdp",
      name: "ОВДП EUR",
      amount: 0,
      currency: "EUR",
      kind: "ovdp",
      status: "active",
      events: [],
      fxRate: { uahPerUnit: 50, asOf: "2026-03-01" },
    };
    // EUR-картка, перерахована за курсом НБУ: `amount` у гривнях.
    const bondBuy: Transaction = {
      ...tx("b1", -10_292_533, "Купівля облігацій"),
      mcc: 4829,
      accountCurrencyCode: 978,
      accountAmount: -203_884,
      amountUah: -10_292_533,
      fxRate: { uahPerUnit: 50.4823, date: "2026-03-05" },
    };

    it("купівля облігацій з активом ОВДП: внесок у валюті рахунку", () => {
      const { hook } = setup([bondBuy], [deposit, ovdpEur]);
      const [s] = hook.result.current.links.suggestions;
      expect([s?.type, s?.kind, s?.assets.map((a) => a.id)]).toEqual([
        "contribution",
        "ovdp",
        ["ovdp"],
      ]);
      act(() => hook.result.current.links.accept(s!));
      expect(eventsOf(hook.result.current.assets, "ovdp")).toEqual([
        expect.objectContaining({
          type: "contribution",
          txId: "b1",
          amountMinor: 203_884,
        }),
      ]);
      expect(hook.result.current.links.suggestions).toEqual([]);
    });

    it("без активу ОВДП: створений з операції актив привʼязує її першим внеском", () => {
      const { hook } = setup([bondBuy], [deposit]);
      const [s] = hook.result.current.links.suggestions;
      expect([s?.assets.length, s?.kind]).toEqual([0, "ovdp"]);
      const created: ManualAsset = {
        ...ovdpEur,
        id: "new",
        events: [
          {
            id: "e1",
            type: "contribution",
            date: "2026-03-05",
            amountMinor: 203_884,
            count: 2,
          },
        ],
      };
      act(() => hook.result.current.links.createFrom(s!, created));
      expect(eventsOf(hook.result.current.assets, "new")).toEqual([
        expect.objectContaining({
          type: "contribution",
          txId: "b1",
          merchantKey: "купівля облігацій",
        }),
      ]);
      expect(hook.result.current.links.suggestions).toEqual([]);
    });

    it("відкриття депозиту пропонує депозит", () => {
      const { hook } = setup([tx("d1", -22_923_100, "Відкриття депозиту")]);
      const [s] = hook.result.current.links.suggestions;
      expect([s?.type, s?.kind, s?.assets.map((a) => a.id)]).toEqual([
        "contribution",
        "deposit",
        ["dep"],
      ]);
    });

    it("процент від облігацій: дохід лише за наявного активу ОВДП", () => {
      const coupon = tx("c1", 157_638, "Процент від облігацій");
      expect(setup([coupon]).hook.result.current.links.suggestions).toEqual([]);
      const { hook, overrideCategory } = setup([coupon], [ovdpEur]);
      const [s] = hook.result.current.links.suggestions;
      expect(s?.type).toBe("income");
      act(() => hook.result.current.links.accept(s!));
      expect(overrideCategory).toHaveBeenLastCalledWith("c1", "in_assets");
    });

    it("надходження від того, кому вносили, пропонується як повернення", () => {
      const paid: ManualAsset = {
        ...fund,
        events: [
          {
            id: "e",
            type: "contribution",
            date: "2026-02-01",
            amountMinor: 9_936_500,
            txId: "old",
            merchantKey: "тов інжур кепітал",
          },
        ],
      };
      const back = tx("w1", 5_000_000, 'ТОВ "ІНЖУР КЕПІТАЛ"');
      const { hook } = setup([back], [paid]);
      const [s] = hook.result.current.links.suggestions;
      expect([s?.type, s?.assets.map((a) => a.id)]).toEqual([
        "withdrawal",
        ["fund"],
      ]);
    });

    it("погашення кредиту й нога пари переказу карток не отримують", () => {
      const { hook } = setup(
        [
          tx("k1", -500_000, "Повне погашення"),
          tx("k2", -80_000, "Погашення наступного платежу"),
          tx("d2", -100_000, "Відкриття депозиту"),
        ],
        [deposit],
        new Set(["d2"]),
      );
      expect(hook.result.current.links.suggestions).toEqual([]);
    });
  });
});

describe("useAssetLinks: курс події з привʼязаної операції", () => {
  beforeEach(() => {
    localStorage.clear();
    markStorageReady();
  });

  const MARCH = { from: "2026-03-01", to: "2026-04-01" };
  // Курс активу навмисно інший: на «Відкладено» він не впливає.
  const usdFund: ManualAsset = {
    id: "usd",
    name: "Долари",
    amount: 0,
    currency: "USD",
    kind: "fund",
    status: "active",
    fxRate: { uahPerUnit: 43, asOf: "2026-03-31" },
    events: [],
  };
  const usdCard = (
    id: string,
    uahPerUnit: number | null,
    amount: number,
  ): Transaction => ({
    ...tx(id, amount, "Interactive Brokers"),
    accountCurrencyCode: 840,
    accountAmount: -100_000,
    fxRate: uahPerUnit ? { uahPerUnit, date: "2026-03-05" } : null,
  });
  const rateOf = (assets: ManualAsset[], id: string) =>
    (
      eventsOf(assets, id)[0] as
        { fxRate?: { uahPerUnit: number; asOf: string } } | undefined
    )?.fxRate;

  it("списання 41 500,00 грн у доларовий актив на 1 000,00 $: курс 41,5 і рівно 41 500,00 грн", () => {
    const debit = tx("t1", -4_150_000, "Freedom Finance");
    const { hook } = setup([debit], [usdFund]);
    act(() =>
      hook.result.current.links
        .linkFor(debit)!
        .onLink("usd", "contribution", 100_000),
    );
    expect(rateOf(hook.result.current.assets, "usd")).toEqual({
      uahPerUnit: 41.5,
      asOf: "2026-03-05",
    });
    expect(
      computeMonthlySaved({ assets: hook.result.current.assets, ...MARCH })
        .totalMinor,
    ).toBe(4_150_000);
  });

  it("операція доларової картки з курсом дає свою гривневу суму", () => {
    const debit = usdCard("t2", 41.2, -4_120_000);
    const { hook } = setup([debit], [usdFund]);
    act(() =>
      hook.result.current.links
        .linkFor(debit)!
        .onLink("usd", "contribution", 100_000),
    );
    expect(rateOf(hook.result.current.assets, "usd")?.uahPerUnit).toBe(41.2);
    expect(
      computeMonthlySaved({ assets: hook.result.current.assets, ...MARCH })
        .totalMinor,
    ).toBe(4_120_000);
  });

  it("операція доларової картки без курсу лишає подію без курсу", () => {
    const debit = usdCard("t3", null, -100_000);
    const { hook } = setup([debit], [usdFund]);
    act(() =>
      hook.result.current.links
        .linkFor(debit)!
        .onLink("usd", "contribution", 100_000),
    );
    expect(eventsOf(hook.result.current.assets, "usd")).toHaveLength(1);
    expect(rateOf(hook.result.current.assets, "usd")).toBeUndefined();
    const saved = computeMonthlySaved({
      assets: hook.result.current.assets,
      ...MARCH,
    });
    expect([saved.totalMinor, saved.noRateEventCount]).toEqual([0, 1]);
  });

  it("повернення несе курс, дохід і гривневий актив ні", () => {
    const credit = tx("t4", 2_150_000, "Freedom Finance");
    const { hook } = setup([credit], [usdFund, deposit]);
    act(() =>
      hook.result.current.links
        .linkFor(credit)!
        .onLink("usd", "withdrawal", 50_000),
    );
    expect(rateOf(hook.result.current.assets, "usd")?.uahPerUnit).toBe(43);
    act(() =>
      hook.result.current.links
        .linkFor(credit)!
        .onLink("usd", "income", 50_000),
    );
    expect(rateOf(hook.result.current.assets, "usd")).toBeUndefined();
    act(() =>
      hook.result.current.links
        .linkFor(credit)!
        .onLink("dep", "withdrawal", 2_150_000),
    );
    expect(rateOf(hook.result.current.assets, "dep")).toBeUndefined();
  });

  it("актив, створений з операції, отримує курс першого внеску", () => {
    const debit = tx("t5", -4_150_000, "Купівля ОВДП");
    const { hook } = setup([debit], []);
    const created: ManualAsset = {
      ...usdFund,
      id: "new",
      events: [
        {
          id: "e1",
          type: "contribution",
          date: "2026-03-05",
          amountMinor: 100_000,
        },
      ],
    };
    act(() =>
      hook.result.current.links.createFrom(
        { tx: debit, type: "contribution", assets: [], kind: "ovdp" },
        created,
      ),
    );
    expect(rateOf(hook.result.current.assets, "new")).toEqual({
      uahPerUnit: 41.5,
      asOf: "2026-03-05",
    });
  });
});
