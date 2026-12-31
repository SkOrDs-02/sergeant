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
  it("не записує пізню відповідь після знищення черги", async () => {
    const merchant = item("кав'ярня тест");
    let complete!: (value: MerchantCategoryResolveResponse) => void;
    const response = new Promise<MerchantCategoryResolveResponse>((resolve) => {
      complete = resolve;
    });
    const resolve = vi.fn(() => response);
    const refiner = createMerchantCategoryRefiner({
      resolve,
      isOnline: () => true,
      hasSession: () => true,
    });
    refiner.enqueue([merchant]);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolve).toHaveBeenCalledOnce();

    refiner.dispose();
    complete({
      catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
      entries: [
        {
          status: "resolved",
          merchantKey: merchant.merchantKey,
          categoryId: "food",
          confidence: 0.9,
        },
      ],
    });
    await vi.runAllTimersAsync();
    expect(readMerchantModelDecisions()).toEqual({});
    expect(readAskedAt()).toEqual({});
    expect(resolve).toHaveBeenCalledOnce();
  });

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

  it("повторне додавання наявного мерчанта не скорочує паузу pending", async () => {
    const { refiner, resolve } = setup();
    const merchant = item("тов лотос");
    refiner.enqueue([merchant]);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolve).toHaveBeenCalledTimes(1);

    refiner.enqueue([merchant]);
    await vi.advanceTimersByTimeAsync(MERCHANT_REFINER_BACKOFF_BASE_MS - 1);
    refiner.enqueue([merchant]);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolve).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it.each(["503", "pending"] as const)(
    "після відновлення мережі повторює запит для тієї самої операції (%s)",
    async (firstAnswer) => {
      let online = true;
      const merchant = item("тов лотос");
      const { refiner, resolve } = setup(
        () => [
          {
            status: "resolved",
            merchantKey: merchant.merchantKey,
            categoryId: "food",
            confidence: 0.9,
          },
        ],
        { isOnline: () => online },
      );
      if (firstAnswer === "503") {
        resolve.mockRejectedValueOnce(
          Object.assign(new Error("Unavailable"), { status: 503 }),
        );
      } else {
        resolve.mockResolvedValueOnce({
          catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
          entries: [{ status: "pending", merchantKey: merchant.merchantKey }],
        });
      }

      refiner.enqueue([merchant]);
      await vi.advanceTimersByTimeAsync(0);
      expect(resolve).toHaveBeenCalledTimes(1);

      online = false;
      await vi.runOnlyPendingTimersAsync();
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(readMerchantModelDecisions()).toEqual({});

      online = true;
      refiner.enqueue([merchant]);
      await vi.runOnlyPendingTimersAsync();
      expect(resolve).toHaveBeenCalledTimes(2);
      expect(readMerchantModelDecisions()[merchant.merchantKey]).toMatchObject({
        categoryId: "food",
        confidence: 0.9,
      });
    },
  );

  it("новий мерчант не скорочує паузу 429 і йде після попереднього запиту", async () => {
    const wait = 7_500;
    const first = item("тов лотос");
    const second = item("фоп світанок");
    const { refiner, resolve } = setup((body) =>
      body.merchants.map((m, index) => ({
        status: "resolved",
        merchantKey: m.description.toLowerCase(),
        categoryId: index === 0 ? "food" : "beauty",
        confidence: 0.9,
      })),
    );
    resolve.mockRejectedValueOnce(
      Object.assign(new Error("Rate limited"), {
        status: 429,
        retryAfterMs: wait,
      }),
    );

    refiner.enqueue([first]);
    await vi.advanceTimersByTimeAsync(0);
    expect(readAskedAt()).toEqual({});

    refiner.enqueue([second]);
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(readMerchantModelDecisions()).toEqual({});

    await vi.advanceTimersByTimeAsync(1);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenLastCalledWith({
      merchants: [
        { description: first.description, mcc: null },
        { description: second.description, mcc: null },
      ],
    });
    expect(readMerchantModelDecisions()).toMatchObject({
      [first.merchantKey]: { categoryId: "food" },
      [second.merchantKey]: { categoryId: "beauty" },
    });
  });

  it("повторне додавання того самого мерчанта не скидає ліміт спроб 503", async () => {
    const merchant = item("тов лотос");
    const { refiner, resolve } = setup();
    resolve.mockRejectedValue(
      Object.assign(new Error("Unavailable"), { status: 503 }),
    );

    refiner.enqueue([merchant]);
    await vi.runAllTimersAsync();
    expect(resolve).toHaveBeenCalledTimes(3);

    refiner.enqueue([merchant]);
    await vi.runAllTimersAsync();
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(readAskedAt()).toEqual({});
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
