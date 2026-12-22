// @vitest-environment jsdom
/**
 * Добір курсу внескам валютних активів (спека
 * `docs/work/specs/finyk-saved-fx-at-contribution.md`).
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computeMonthlySaved } from "@sergeant/finyk-domain/domain/assets/savings";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const { getNbuRates, mirror, session, online } = vi.hoisted(() => ({
  getNbuRates: vi.fn(),
  mirror: { transactions: [] as unknown[] },
  session: { user: { id: "u1" } as { id: string } | null },
  online: { value: true },
}));

vi.mock("@shared/api", () => ({ apiClient: { finyk: { getNbuRates } } }));
vi.mock("../../../core/auth/AuthContext", () => ({
  useAuthOptional: () => ({ user: session.user }),
}));
vi.mock("@shared/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => online.value,
}));
vi.mock("./useFinykStatTransactions", () => ({
  useFinykMirrorTransactions: () => mirror.transactions,
}));

import {
  markStorageBooting,
  markStorageReady,
} from "../../../core/db/storageReady";
import { fromDomainAsset, toDomainAsset } from "../lib/manualAssetAdapter";
import type { ManualAsset } from "./useStorage";
import {
  applyEventRates,
  chunkRatePairs,
  collectEventRateNeeds,
  fetchEventRates,
  useAssetEventRates,
  type NbuRatePair,
} from "./useAssetEventRates";

const TODAY = "2026-03-20";
const MARCH = { from: "2026-03-01", to: "2026-04-01" };

const contribution = (id: string, date: string, extra: object = {}) => ({
  id,
  type: "contribution" as const,
  date,
  amountMinor: 10_000,
  ...extra,
});
const usd = (events: object[], extra: object = {}): ManualAsset => ({
  id: "usd",
  name: "Долари",
  amount: 0,
  currency: "USD",
  kind: "fund",
  fxRate: { uahPerUnit: 45, asOf: "2026-03-19" },
  events,
  linkedTxIds: ["keep-me"],
  ...extra,
});
const eventsOf = (assets: ManualAsset[]) =>
  assets.flatMap(
    (a) =>
      (a["events"] ?? []) as {
        id: string;
        fxRate?: { uahPerUnit: number; asOf: string };
      }[],
  );
const rate = (currencyCode: 840 | 978, date: string, uahPerUnit: number) => ({
  currencyCode,
  date,
  uahPerUnit,
  sourceDate: date,
});

describe("collectEventRateNeeds", () => {
  it("питає НБУ лише про внески й повернення валютних активів без курсу", () => {
    const assets = [
      usd([
        contribution("a", "2026-03-10"),
        contribution("b", "2026-03-11", {
          fxRate: { uahPerUnit: 41, asOf: "2026-03-11" },
        }),
        { ...contribution("c", "2026-03-12"), type: "withdrawal" },
        { ...contribution("d", "2026-03-12"), type: "income" },
        { ...contribution("e", "2026-03-12"), type: "valuation" },
        contribution("future", "2026-03-21"),
      ]),
      usd([contribution("uah", "2026-03-10")], { id: "dep", currency: "UAH" }),
      usd([contribution("eur", "2026-03-10")], { id: "eur", currency: "EUR" }),
      usd([contribution("pln", "2026-03-10")], { id: "pln", currency: "PLN" }),
    ];
    const needs = collectEventRateNeeds(assets, [], TODAY);
    expect(needs.fromTx.size).toBe(0);
    expect(Object.fromEntries(needs.fromNbu)).toEqual({
      a: { currencyCode: 840, date: "2026-03-10" },
      c: { currencyCode: 840, date: "2026-03-12" },
      eur: { currencyCode: 978, date: "2026-03-10" },
    });
  });

  it("привʼязана подія бере курс зі своєї операції, а без неї питає НБУ", () => {
    const tx = {
      id: "t1",
      amount: -415_000,
      time: 1_772_700_000,
    } as unknown as Transaction;
    const needs = collectEventRateNeeds(
      [
        usd([
          contribution("a", "2026-03-10", { txId: "t1" }),
          contribution("b", "2026-03-10", { txId: "gone" }),
        ]),
      ],
      [tx],
      TODAY,
    );
    expect(Object.fromEntries(needs.fromTx)).toEqual({
      a: { uahPerUnit: 41.5, asOf: "2026-03-10" },
    });
    expect([...needs.fromNbu.keys()]).toEqual(["b"]);
  });
});

describe("applyEventRates", () => {
  const rates = new Map([["a", { uahPerUnit: 41, asOf: "2026-03-10" }]]);

  it("кладе курс у подію і не губить поля, яких домен не знає", () => {
    const [next] = applyEventRates(
      [usd([contribution("a", "2026-03-10")])],
      rates,
    );
    expect(eventsOf([next!])[0]?.fxRate).toEqual({
      uahPerUnit: 41,
      asOf: "2026-03-10",
    });
    expect(next!["linkedTxIds"]).toEqual(["keep-me"]);
  });

  it("повторний прогін нічого не переписує і повертає той самий масив", () => {
    const once = applyEventRates(
      [usd([contribution("a", "2026-03-10")])],
      rates,
    );
    const twice = applyEventRates(
      once,
      new Map([["a", { uahPerUnit: 99, asOf: "2026-03-10" }]]),
    );
    expect(twice).toBe(once);
    expect(eventsOf(twice)[0]?.fxRate?.uahPerUnit).toBe(41);
  });

  it("подія з курсом переживає toDomainAsset → fromDomainAsset", () => {
    const [stored] = applyEventRates(
      [usd([contribution("a", "2026-03-10")])],
      rates,
    );
    const back = fromDomainAsset(toDomainAsset(stored!), stored!);
    expect(eventsOf([back])[0]?.fxRate).toEqual({
      uahPerUnit: 41,
      asOf: "2026-03-10",
    });
    expect(
      computeMonthlySaved({
        assets: [JSON.parse(JSON.stringify(back))],
        ...MARCH,
      }).totalMinor,
    ).toBe(410_000);
  });
});

describe("chunkRatePairs і fetchEventRates", () => {
  it("у порції не більше 14 різних дат, пари без дублів", () => {
    const pairs: NbuRatePair[] = Array.from({ length: 30 }, (_, i) => ({
      currencyCode: i % 2 ? 840 : 978,
      date: `2026-01-${String(Math.floor(i / 2) + 1).padStart(2, "0")}`,
    }));
    const chunks = chunkRatePairs([...pairs, ...pairs]);
    expect(chunks.map((c) => c.length)).toEqual([28, 2]);
    expect(chunks.map((c) => new Set(c.map((p) => p.date)).size)).toEqual([
      14, 1,
    ]);
  });

  it("збій запиту (зокрема 404 старого API) не кидає і не дає курсів", async () => {
    const fromNbu = new Map<string, NbuRatePair>([
      ["a", { currencyCode: 840, date: "2026-03-10" }],
    ]);
    const failing = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("Not Found"), { status: 404 }),
      );
    await expect(fetchEventRates(fromNbu, failing)).resolves.toEqual(new Map());
  });

  it("курс лягає з датою джерела НБУ; пара без відповіді лишається без курсу", async () => {
    const fromNbu = new Map<string, NbuRatePair>([
      ["a", { currencyCode: 840, date: "2026-03-08" }],
      ["b", { currencyCode: 840, date: "2026-03-08" }],
      ["c", { currencyCode: 978, date: "2026-03-08" }],
    ]);
    const out = await fetchEventRates(fromNbu, async () => ({
      rates: [{ ...rate(840, "2026-03-08", 41.5), sourceDate: "2026-03-06" }],
    }));
    expect(Object.fromEntries(out)).toEqual({
      a: { uahPerUnit: 41.5, asOf: "2026-03-06" },
      b: { uahPerUnit: 41.5, asOf: "2026-03-06" },
    });
  });
});

describe("useAssetEventRates", () => {
  beforeEach(() => {
    getNbuRates.mockReset();
    mirror.transactions = [];
    session.user = { id: "u1" };
    online.value = true;
    markStorageReady();
  });

  function setup(initial: ManualAsset[]) {
    return renderHook(() => {
      const [assets, setAssets] = useState(initial);
      useAssetEventRates({ manualAssets: assets, setManualAssets: setAssets });
      return { assets, setAssets };
    });
  }

  it("подія без курсу отримує курс із сервера, і «Відкладено» від курсу активу не залежить", async () => {
    getNbuRates.mockResolvedValue({ rates: [rate(840, "2026-03-10", 41)] });
    const hook = setup([usd([contribution("a", "2026-03-10")])]);
    await waitFor(() =>
      expect(eventsOf(hook.result.current.assets)[0]?.fxRate?.uahPerUnit).toBe(
        41,
      ),
    );
    expect(getNbuRates).toHaveBeenCalledTimes(1);
    expect(getNbuRates).toHaveBeenCalledWith({
      pairs: [{ currencyCode: 840, date: "2026-03-10" }],
    });
    expect(
      computeMonthlySaved({ assets: hook.result.current.assets, ...MARCH })
        .totalMinor,
    ).toBe(410_000);
  });

  it("помилка запиту лишає подію без курсу і більше не питає в цьому відкритті", async () => {
    getNbuRates.mockRejectedValue(
      Object.assign(new Error("Not Found"), { status: 404 }),
    );
    const hook = setup([usd([contribution("a", "2026-03-10")])]);
    await waitFor(() => expect(getNbuRates).toHaveBeenCalledTimes(1));
    // Інша правка активів перезапускає ефект, але пара вже питана.
    act(() => hook.result.current.setAssets((list) => [...list]));
    await act(async () => {
      await Promise.resolve();
    });
    expect(getNbuRates).toHaveBeenCalledTimes(1);
    expect(eventsOf(hook.result.current.assets)[0]?.fxRate).toBeUndefined();
  });

  it("анонім, офлайн і холодне сховище сервер не питають", async () => {
    session.user = null;
    setup([usd([contribution("a", "2026-03-10")])]);
    session.user = { id: "u1" };
    online.value = false;
    setup([usd([contribution("a", "2026-03-10")])]);
    online.value = true;
    markStorageBooting();
    setup([usd([contribution("a", "2026-03-10")])]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(getNbuRates).not.toHaveBeenCalled();
  });

  it("курс НБУ не губиться, коли той самий прогін ще й ставить курс з операції", async () => {
    mirror.transactions = [{ id: "t1", amount: -415_000, time: 1_772_700_000 }];
    getNbuRates.mockResolvedValue({ rates: [rate(840, "2026-03-11", 42)] });
    const hook = setup([
      usd([
        contribution("a", "2026-03-10", { txId: "t1" }),
        contribution("b", "2026-03-11"),
      ]),
    ]);
    await waitFor(() =>
      expect(
        eventsOf(hook.result.current.assets).map((e) => e.fxRate?.uahPerUnit),
      ).toEqual([41.5, 42]),
    );
    expect(getNbuRates).toHaveBeenCalledTimes(1);
  });

  it("новий внесок на вже запитану дату отримує курс без другого запиту", async () => {
    getNbuRates.mockResolvedValue({ rates: [rate(840, "2026-03-10", 41)] });
    const hook = setup([usd([contribution("a", "2026-03-10")])]);
    await waitFor(() =>
      expect(eventsOf(hook.result.current.assets)[0]?.fxRate?.uahPerUnit).toBe(
        41,
      ),
    );
    act(() =>
      hook.result.current.setAssets((list) =>
        list.map((a) => ({
          ...a,
          events: [
            ...(a["events"] as object[]),
            contribution("c", "2026-03-10"),
          ],
        })),
      ),
    );
    await waitFor(() =>
      expect(eventsOf(hook.result.current.assets)[1]?.fxRate?.uahPerUnit).toBe(
        41,
      ),
    );
    expect(getNbuRates).toHaveBeenCalledTimes(1);
  });

  it("привʼязана подія отримує курс операції без запиту до сервера", async () => {
    mirror.transactions = [{ id: "t1", amount: -415_000, time: 1_772_700_000 }];
    const hook = setup([
      usd([contribution("a", "2026-03-10", { txId: "t1" })]),
    ]);
    await waitFor(() =>
      expect(eventsOf(hook.result.current.assets)[0]?.fxRate?.uahPerUnit).toBe(
        41.5,
      ),
    );
    expect(getNbuRates).not.toHaveBeenCalled();
  });
});
