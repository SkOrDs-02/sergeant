// @vitest-environment jsdom
/**
 * Привʼязка операцій до рахунків-активів і пропозиції «Схоже на внесок у …»
 * (спека `docs/work/specs/finyk-savings-assets.md`).
 */
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computeMonthlySaved } from "@sergeant/finyk-domain/domain/assets/savings";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import type { ManualAsset } from "../../hooks/useStorage";
import {
  markStorageBooting,
  markStorageReady,
} from "../../../../core/db/storageReady";
import { txAmountInAsset, useAssetLinks } from "./useAssetLinks";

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

  it("за збігу отримувача депозиту можна створити новий або вибрати з усіх відкритих", () => {
    const prev = tx("prev", -100_000, "Платіж банку");
    const next = tx("next", -100_000, "Платіж банку");
    const { hook } = setup(
      [prev, next],
      [
        deposit,
        { ...deposit, id: "other" },
        { ...deposit, id: "closed", status: "closed" },
      ],
    );
    act(() =>
      hook.result.current.links
        .linkFor(prev)!
        .onLink("dep", "contribution", 100_000),
    );
    const s = hook.result.current.links.suggestions[0]!;
    expect(s.explicitOpening).toBe(false);
    expect(s.canCreateDeposit).toBe(true);
    expect(s.assets.map((a) => a.id)).toEqual(["dep", "other"]);
    act(() => hook.result.current.links.accept(s, "missing"));
    expect(eventsOf(hook.result.current.assets, "dep")).toHaveLength(1);
  });

  it("друге відкриття в тому самому банку лишає вибір і не дублює внесок", () => {
    const first = tx("a", -320000, "Відкриття депозиту");
    const second = tx("b", -210000, "Відкриття депозиту");
    const { hook } = setup([first, second], []);
    const create = hook.result.current.links.createFrom;
    const s = hook.result.current.links.suggestions[0]!;
    const asset = {
      ...deposit,
      events: [
        {
          id: "ev",
          type: "contribution",
          amountMinor: 320000,
          date: "2026-03-05",
        },
      ],
    };
    act(() => {
      create(s, asset);
      create(s, { ...asset, id: "unexpected" });
    });
    expect(hook.result.current.assets).toHaveLength(1);
    const next = hook.result.current.links.suggestions[0]!;
    expect(next.kind).toBe("deposit");
    expect(next.assets.map((a) => a.id)).toEqual(["dep"]);
    act(() => hook.result.current.links.accept(next, "dep"));
    expect(
      eventsOf(hook.result.current.assets, "dep").map((e) => e.txId),
    ).toEqual(["a", "b"]);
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
    amountUah: uahPerUnit ? amount : null,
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

  it("без гривневого еквівалента пропонує лише актив у валюті рахунку", () => {
    const debit = {
      ...usdCard("pending-fx", null, -100_000),
      description: "Відкриття депозиту",
    };
    const usdDeposit = { ...deposit, id: "usd-deposit", currency: "USD" };
    const eurDeposit = {
      ...deposit,
      id: "eur-deposit",
      currency: "EUR",
      fxRate: { uahPerUnit: 45, asOf: "2026-03-05" },
    };
    const { hook } = setup([debit], [deposit, eurDeposit, usdDeposit]);
    expect(txAmountInAsset(debit, deposit)).toBeNull();
    expect(txAmountInAsset(debit, eurDeposit)).toBeNull();
    const [suggestion] = hook.result.current.links.suggestions;
    expect(suggestion?.assets.map((asset) => asset.id)).toEqual([
      "usd-deposit",
    ]);
    act(() => hook.result.current.links.accept(suggestion!, usdDeposit.id));
    expect(eventsOf(hook.result.current.assets, usdDeposit.id)).toEqual([
      expect.objectContaining({ amountMinor: 100_000 }),
    ]);
  });

  it("точна гривнева сума зі statement лишається доступною без окремого курсу", () => {
    const debit = {
      ...usdCard("exact-uah", null, -4_120_000),
      amountUah: -4_120_000,
    };
    expect(txAmountInAsset(debit, deposit)).toBe(4_120_000);
    const { hook } = setup([debit], [usdFund]);
    act(() =>
      hook.result.current.links
        .linkFor(debit)!
        .onLink("usd", "contribution", 100_000),
    );
    expect(rateOf(hook.result.current.assets, "usd")?.uahPerUnit).toBe(41.2);
  });

  it("не пропонує створити гривневий актив з валютної операції з невідомим кодом", () => {
    const debit = {
      ...tx("pending-code", -100_000, "Відкриття депозиту"),
      accountCurrencyCode: 0,
      accountAmount: -100_000,
    };
    const { hook } = setup([debit], []);
    expect(hook.result.current.links.suggestions).toEqual([]);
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
