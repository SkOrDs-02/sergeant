import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib/merchantModelCategory";

const store = new Map<string, unknown>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadLS: (k: string) => (store.has(k) ? store.get(k) : null),
  safeWriteLS: (k: string, v: unknown) => {
    store.set(k, JSON.parse(JSON.stringify(v)));
    return true;
  },
  webKVStore: { onChange: () => () => undefined },
}));

import type {
  MerchantCategoryResolveBody,
  MerchantCategoryResolveResponse,
} from "@sergeant/shared";
import {
  MERCHANT_REFINER_BACKOFF_BASE_MS,
  MERCHANT_REFINER_BATCH_SIZE,
  createMerchantCategoryRefiner,
  type MerchantRefinerDeps,
} from "./merchantCategoryRefiner";
import {
  ASK_AGAIN_MS,
  readAskedAt,
  readMerchantModelDecisions,
  recordMerchantModelDecisions,
} from "./merchantCategoryDecisions";
import { MERCHANT_MODEL_WEAK_REASK_MS } from "@sergeant/finyk-domain/lib/merchantModelCategory";

const item = (key: string) => ({
  merchantKey: key,
  description: key.toUpperCase(),
  mcc: null,
});

function setup(
  answer: (
    body: MerchantCategoryResolveBody,
  ) => MerchantCategoryResolveResponse["entries"] = (body) =>
    body.merchants.map((m) => ({
      status: "pending",
      merchantKey: m.description.toLowerCase(),
    })),
  over: Partial<MerchantRefinerDeps> = {},
) {
  const resolve = vi.fn(async (body: MerchantCategoryResolveBody) => ({
    catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
    entries: answer(body),
  }));
  const refiner = createMerchantCategoryRefiner({
    resolve,
    isOnline: () => true,
    hasSession: () => true,
    ...over,
  });
  return { refiner, resolve };
}

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("фоновий refiner мерчантів", () => {
  it("resolved потрапляє в стор, ключ позначено як спитаний", async () => {
    const { refiner, resolve } = setup((body) =>
      body.merchants.map((m) => ({
        status: "resolved",
        merchantKey: m.description.toLowerCase(),
        categoryId: "beauty",
        confidence: 0.9,
      })),
    );
    refiner.enqueue([item("фоп ковальчук")]);
    await vi.runOnlyPendingTimersAsync();
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(readMerchantModelDecisions()).toEqual({
      "фоп ковальчук": {
        categoryId: "beauty",
        confidence: 0.9,
        receivedAt: expect.any(Number),
      },
    });
    expect(readAskedAt()["фоп ковальчук"]).toBeTypeOf("number");
  });

  it("надходження йде з kind income, витрата без поля", async () => {
    const { refiner, resolve } = setup();
    refiner.enqueue([
      item("фоп ковальчук"),
      {
        merchantKey: "in:тов інжур кепітал",
        description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
        mcc: null,
        kind: "income",
      },
    ]);
    await vi.runOnlyPendingTimersAsync();
    expect(resolve.mock.calls[0]?.[0].merchants).toEqual([
      { description: "ФОП КОВАЛЬЧУК", mcc: null },
      {
        description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
        mcc: null,
        kind: "income",
      },
    ]);
  });

  it("відповідь старого сервера про витрату не пишеться під ключ надходження", async () => {
    const income = {
      merchantKey: "in:тов інжур кепітал",
      description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
      mcc: null,
      kind: "income" as const,
    };
    const { refiner } = setup(() => [
      {
        status: "resolved",
        merchantKey: "від тов інжур кепітал",
        categoryId: "investments",
        confidence: 0.9,
      },
    ]);
    refiner.enqueue([income]);
    await vi.runOnlyPendingTimersAsync();
    expect(readMerchantModelDecisions()).toEqual({});

    const second = setup(() => [
      {
        status: "resolved",
        merchantKey: income.merchantKey,
        categoryId: "groceries",
        confidence: 0.9,
      },
    ]);
    vi.advanceTimersByTime(ASK_AGAIN_MS + 1);
    second.refiner.enqueue([income]);
    await vi.runOnlyPendingTimersAsync();
    expect(readMerchantModelDecisions()).toEqual({});
  });

  it("пачки не більші за 30", async () => {
    const { refiner, resolve } = setup();
    refiner.enqueue(
      Array.from({ length: MERCHANT_REFINER_BATCH_SIZE + 5 }, (_, i) =>
        item(`мерчант ${String.fromCharCode(1072 + (i % 30))}${i}`),
      ),
    );
    await vi.runOnlyPendingTimersAsync();
    const sizes = resolve.mock.calls.map((c) => c[0].merchants.length);
    expect(sizes[0]).toBe(MERCHANT_REFINER_BATCH_SIZE);
    expect(sizes[1]).toBe(5);
  });

  it("pending перепитується після паузи, а не одразу", async () => {
    const { refiner, resolve } = setup();
    refiner.enqueue([item("тов лотос")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolve).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MERCHANT_REFINER_BACKOFF_BASE_MS + 1);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("спитаний нещодавно ключ не шлеться вдруге, після паузи шлеться", async () => {
    const first = setup();
    first.refiner.enqueue([item("тов лотос")]);
    await vi.advanceTimersByTimeAsync(0);
    first.refiner.dispose();

    const second = setup();
    second.refiner.enqueue([item("тов лотос")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(second.resolve).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + ASK_AGAIN_MS + 1);
    second.refiner.enqueue([item("тов лотос")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(second.resolve).toHaveBeenCalledTimes(1);
  });

  it("офлайн і без сесії нічого не шле", async () => {
    const off = setup(undefined, { isOnline: () => false });
    off.refiner.enqueue([item("a b")]);
    await vi.runOnlyPendingTimersAsync();
    expect(off.resolve).not.toHaveBeenCalled();
    const anon = setup(undefined, { hasSession: () => false });
    anon.refiner.enqueue([item("a b")]);
    await vi.runOnlyPendingTimersAsync();
    expect(anon.resolve).not.toHaveBeenCalled();
  });

  it("400 остаточне: ключ більше не шлеться в цій сесії", async () => {
    const resolve = vi.fn(async () => {
      throw Object.assign(new Error("bad"), { status: 400 });
    });
    const refiner = createMerchantCategoryRefiner({
      resolve,
      isOnline: () => true,
      hasSession: () => true,
    });
    refiner.enqueue([item("x y")]);
    await vi.runOnlyPendingTimersAsync();
    refiner.enqueue([item("x y")]);
    await vi.runOnlyPendingTimersAsync();
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  describe("перепитування слабких рішень (2026-12-16)", () => {
    const T0 = 1_000_000_000_000;
    function setupAt(clock: { t: number }) {
      return setup(undefined, { now: () => clock.t });
    }

    it("слабке рішення до 14 днів не шлеться, після шлеться", async () => {
      const clock = { t: T0 };
      recordMerchantModelDecisions(
        [{ merchantKey: "нова пошта", categoryId: "other", confidence: 0.5 }],
        T0,
      );
      const { refiner, resolve } = setupAt(clock);
      clock.t = T0 + MERCHANT_MODEL_WEAK_REASK_MS - 1;
      refiner.enqueue([item("нова пошта")]);
      await vi.runOnlyPendingTimersAsync();
      expect(resolve).not.toHaveBeenCalled();

      clock.t = T0 + MERCHANT_MODEL_WEAK_REASK_MS;
      refiner.enqueue([item("нова пошта")]);
      await vi.runOnlyPendingTimersAsync();
      expect(resolve).toHaveBeenCalledTimes(1);
    });

    it("сильне рішення не перепитується ніколи", async () => {
      const clock = { t: T0 };
      recordMerchantModelDecisions(
        [{ merchantKey: "сільпо", categoryId: "food", confidence: 0.9 }],
        T0,
      );
      const { refiner, resolve } = setupAt(clock);
      clock.t = T0 + 10 * MERCHANT_MODEL_WEAK_REASK_MS;
      refiner.enqueue([item("сільпо")]);
      await vi.runOnlyPendingTimersAsync();
      expect(resolve).not.toHaveBeenCalled();
    });

    it("та сама слабка відповідь сервера оновлює час рішення", () => {
      recordMerchantModelDecisions(
        [{ merchantKey: "k", categoryId: "other", confidence: 0.4 }],
        T0,
      );
      recordMerchantModelDecisions(
        [{ merchantKey: "k", categoryId: "other", confidence: 0.4 }],
        T0 + 5,
      );
      expect(readMerchantModelDecisions()["k"]?.receivedAt).toBe(T0 + 5);
    });
  });
});
