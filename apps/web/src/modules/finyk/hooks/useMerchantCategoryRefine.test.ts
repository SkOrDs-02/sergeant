// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import type {
  MerchantCategoryRefiner,
  MerchantRefinerDeps,
} from "../lib/merchantCategoryRefiner";
import {
  collectMerchantAskItems,
  useFinykMerchantCategoryRefine,
  useMerchantCategoryRefine,
} from "./useMerchantCategoryRefine";

const { auth, online, ready, mirror, createRefiner } = vi.hoisted(() => ({
  auth: vi.fn<() => { user: { id: string } } | null>(),
  online: vi.fn<() => boolean>(),
  ready: vi.fn<() => boolean>(),
  mirror: vi.fn<() => Transaction[]>(),
  createRefiner:
    vi.fn<(deps: MerchantRefinerDeps) => MerchantCategoryRefiner>(),
}));
vi.mock("../../../core/auth/AuthContext", () => ({ useAuthOptional: auth }));
vi.mock("@shared/hooks/useOnlineStatus", () => ({ useOnlineStatus: online }));
vi.mock("../../../core/db/storageReady", () => ({ useStorageReady: ready }));
vi.mock("./useFinykStatTransactions", () => ({
  useFinykMirrorTransactions: mirror,
}));
vi.mock("../lib/merchantCategoryRefiner", () => ({
  createMerchantCategoryRefiner: createRefiner,
}));
vi.mock("@shared/api", () => ({
  apiClient: { finyk: { resolveMerchantCategories: vi.fn() } },
}));

const base: Transaction = {
  id: "t1",
  amount: -10000,
  date: "2026-12-10",
  categoryId: "",
  type: "expense",
  source: "mono",
  time: 1_765_000_000,
  description: "ФОП Ковальчук Ірина",
  mcc: 7299,
  accountId: "a",
  manual: false,
  _source: "mono",
  _accountId: "a",
  _manual: false,
};

const collect = (
  transactions: Transaction[],
  txCategories: Record<string, string> = {},
) =>
  collectMerchantAskItems({
    transactions,
    txCategories,
    merchantRuleIndex: null,
    customCategories: [],
  });

describe("collectMerchantAskItems", () => {
  it("один запис на мерчанта, з першим описом і MCC", () => {
    const items = collect([
      base,
      { ...base, id: "t2", description: "ФОП Ковальчук Ірина 2" },
    ]);
    expect(items).toEqual([
      {
        merchantKey: "фоп ковальчук ірина",
        description: "ФОП Ковальчук Ірина",
        mcc: 7299,
      },
    ]);
  });

  it("не питає про те, що вже знає автоматика, override, переказ людини й ручне", () => {
    expect(
      collect([
        { ...base, id: "s", description: "Сільпо", mcc: 5411 },
        { ...base, id: "i", amount: 5000, description: "Від: Олена Ш." },
        { ...base, id: "m", _manual: true, manual: true },
      ]),
    ).toEqual([]);
    expect(collect([base], { t1: "beauty" })).toEqual([]);
  });

  it("надходження від компанії питається з ключем in: і kind income", () => {
    expect(
      collect([
        {
          ...base,
          id: "i",
          amount: 120000,
          description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
          mcc: 4829,
        },
      ]),
    ).toEqual([
      {
        merchantKey: "in:тов інжур кепітал",
        description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
        mcc: 4829,
        kind: "income",
      },
    ]);
  });

  it("невідомий MCC стає null", () => {
    expect(collect([{ ...base, mcc: 0 }])[0]?.mcc).toBeNull();
  });
});

describe("фонове уточнення категорій", () => {
  const transactions = [base];
  const options = {
    transactions,
    txCategories: undefined,
    merchantRuleIndex: null,
    customCategories: undefined,
  };
  const first = { enqueue: vi.fn(), dispose: vi.fn() };
  const second = { enqueue: vi.fn(), dispose: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    auth.mockReturnValue({ user: { id: "account-a" } });
    online.mockReturnValue(true);
    ready.mockReturnValue(true);
    mirror.mockReturnValue(transactions);
    createRefiner.mockReturnValueOnce(first).mockReturnValueOnce(second);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function passIdleDelay() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await vi.dynamicImportSettled();
    });
  }

  it("викидає чергу попереднього акаунта навіть за тих самих ключів мерчанта", async () => {
    const { rerender } = renderHook(() => useMerchantCategoryRefine(options));
    await passIdleDelay();
    expect(first.enqueue).toHaveBeenCalledExactlyOnceWith(
      collect(transactions),
    );
    const firstSession = createRefiner.mock.calls[0]?.[0];
    expect(firstSession?.hasSession()).toBe(true);

    auth.mockReturnValue({ user: { id: "account-b" } });
    rerender();

    expect(first.dispose).toHaveBeenCalledOnce();
    expect(firstSession?.hasSession()).toBe(false);
    await passIdleDelay();
    expect(second.enqueue).toHaveBeenCalledExactlyOnceWith(
      collect(transactions),
    );
  });

  it.each(["анонім", "офлайн", "сховище не готове"])(
    "не створює черги за умови «%s»",
    async (state) => {
      if (state === "анонім") auth.mockReturnValue(null);
      if (state === "офлайн") online.mockReturnValue(false);
      if (state === "сховище не готове") ready.mockReturnValue(false);
      renderHook(() => useFinykMerchantCategoryRefine({}));
      await passIdleDelay();
      expect(createRefiner).not.toHaveBeenCalled();
    },
  );

  it("скасовує браузерне очікування після виходу з акаунта", () => {
    const requestIdle = vi.fn().mockReturnValue(42);
    const cancelIdle = vi.fn();
    vi.stubGlobal("requestIdleCallback", requestIdle);
    vi.stubGlobal("cancelIdleCallback", cancelIdle);
    const { rerender } = renderHook(() => useMerchantCategoryRefine(options));
    expect(requestIdle).toHaveBeenCalledOnce();

    auth.mockReturnValue(null);
    rerender();

    expect(cancelIdle).toHaveBeenCalledExactlyOnceWith(42);
    expect(createRefiner).not.toHaveBeenCalled();
  });
});
