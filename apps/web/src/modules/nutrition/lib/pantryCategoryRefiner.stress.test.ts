/**
 * Стрес планувальника категорій: сотні назв, дублікати, гігантські назви,
 * відповідь сервера не тієї форми, повтор після помилки без зациклення.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadLS: (k: string) => (store.has(k) ? store.get(k) : null),
  safeWriteLS: (k: string, v: unknown) => {
    store.set(k, JSON.parse(JSON.stringify(v)));
    return true;
  },
}));

import { FOOD_CATALOG_VERSION } from "@sergeant/nutrition-domain";
import {
  REFINER_BATCH_SIZE,
  REFINER_MAX_FAILURES,
  createPantryCategoryRefiner,
  type RefinerDeps,
} from "./pantryCategoryRefiner";
import { readDecisions } from "./pantryCategoryDecisions";

type Body = { names: string[]; poll?: boolean };

function setup(resolve: RefinerDeps["resolve"]) {
  const calls: Body[] = [];
  const refiner = createPantryCategoryRefiner({
    resolve: async (body) => {
      calls.push(body);
      return resolve(body);
    },
    isOnline: () => true,
    hasSession: () => true,
  });
  return { refiner, calls };
}

const pending = (body: Body) =>
  ({
    catalogVersion: FOOD_CATALOG_VERSION,
    entries: body.names.map((name) => ({
      name,
      nameNorm: name.toLowerCase(),
      status: "pending",
    })),
  }) as never;

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

// Нут і нащадки проходять фільтр «потрібна модель»: різні хвости дають різні ключі.
const names = (n: number) =>
  Array.from({ length: n }, (_, i) => `Нут ${"ж".repeat(i % 7)}${i}х`);

describe("планувальник категорій: навантаження", () => {
  it("сотні назв з дублікатами: кожна унікальна назва питається один раз, пачки до 30", async () => {
    const { refiner, calls } = setup(async (b) => pending(b));
    const unique = names(300);
    refiner.enqueue([
      ...unique,
      ...unique,
      ...unique.map((n) => n.toUpperCase()),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    const first = calls.filter((c) => !c.poll);
    expect(first.every((c) => c.names.length <= REFINER_BATCH_SIZE)).toBe(true);
    const asked = first.flatMap((c) => c.names.map((n) => n.toLowerCase()));
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBe(300);
    refiner.dispose();
  });

  it("порожні, пробільні, гігантські й не-рядкові назви відсіюються без падіння", async () => {
    const { refiner, calls } = setup(async (b) => pending(b));
    refiner.enqueue([
      "",
      "   ",
      "\n\t",
      "х".repeat(100_000),
      "🍎🍎🍎",
      "1234",
      null as never,
      undefined as never,
      42 as never,
      "Нут",
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.flatMap((c) => c.names)).toEqual(["Нут"]);
    refiner.dispose();
  });
});

describe("планувальник категорій: відповідь не тієї форми", () => {
  const BAD: [string, unknown][] = [
    ["null", null],
    ["без entries", { catalogVersion: FOOD_CATALOG_VERSION }],
    ["entries рядок", { catalogVersion: FOOD_CATALOG_VERSION, entries: "x" }],
    ["entry null", { catalogVersion: FOOD_CATALOG_VERSION, entries: [null] }],
    [
      "невідомий статус і категорія",
      {
        catalogVersion: FOOD_CATALOG_VERSION,
        entries: [{ name: "Нут", status: "wat", categoryId: 5 }],
      },
    ],
  ];

  it.each(BAD)(
    "%s: без необробленого винятку і без зациклення",
    async (_n, res) => {
      const { refiner, calls } = setup(async () => res as never);
      refiner.enqueue(["Нут"]);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      // Стеля: початковий запит + повтори до порогу збоїв; далі тиша.
      expect(calls.length).toBeLessThanOrEqual(REFINER_MAX_FAILURES + 1);
      const settled = calls.length;
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(calls.length).toBe(settled);
      refiner.dispose();
    },
  );

  it("одна зіпсована відповідь не отруює наступні валідні назви", async () => {
    let bad = true;
    const { refiner, calls } = setup(async (b) => {
      if (bad)
        return {
          catalogVersion: FOOD_CATALOG_VERSION,
          entries: [null],
        } as never;
      return {
        catalogVersion: FOOD_CATALOG_VERSION,
        entries: b.names.map((name) => ({
          name,
          nameNorm: name.toLowerCase(),
          status: "resolved",
          categoryId: "legumes",
          source: "ai",
        })),
      } as never;
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    bad = false;
    refiner.enqueue(["Квасоля червона"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.at(-1)?.names).toContain("Квасоля червона");
    expect(Object.keys(readDecisions()).length).toBeGreaterThan(0);
    refiner.dispose();
  });

  it("повтор після помилки мережі не дублює назви в запиті", async () => {
    let fail = 2;
    const { refiner, calls } = setup(async (b) => {
      if (fail-- > 0) throw new Error("offline");
      return pending(b);
    });
    refiner.enqueue(["Нут", "Нут", "нут"]);
    await vi.advanceTimersByTimeAsync(60_000);
    for (const c of calls) expect(new Set(c.names).size).toBe(c.names.length);
    refiner.dispose();
  });
});
