// @vitest-environment jsdom
/**
 * Хвости відкату поповнення комори («Повернути»): рядок, створений у тому ж
 * пакеті; ідемпотентність; змінений вимір; гонка з іншою зміною в тому ж тіку.
 */
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return { ...actual, nutritionApi: { parsePantry: vi.fn() } };
});

vi.mock("../../../core/access/useCanUse", async () => {
  const actual = await vi.importActual<
    typeof import("../../../core/access/useCanUse")
  >("../../../core/access/useCanUse");
  return {
    ...actual,
    useCanUse: () => () => null,
    useAccessGuard: () => (_feature: unknown, run: () => void) => run(),
  };
});

vi.mock("../lib/nutritionStorage", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/nutritionStorage")
  >("../lib/nutritionStorage");
  return {
    ...actual,
    appendNutritionPantryEvent: vi.fn(),
    backfillNutritionPantryCheckpoints: vi.fn(),
  };
});

import { useNutritionPantries } from "./useNutritionPantries";
import { appendNutritionPantryEvent } from "../lib/nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";

const appendMock = vi.mocked(appendNutritionPantryEvent);

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function seed(items: any[]) {
  __setNutritionSqliteCacheForTests({
    pantries: [{ id: "home", name: "Дім", items, text: "" }],
    activePantryId: "home",
  });
  notifyNutritionSqliteCacheRefresh();
}

function render() {
  return renderHook(
    () =>
      useNutritionPantries({
        setBusy: vi.fn(),
        setErr: vi.fn(),
        setStatusText: vi.fn(),
        setDenial: vi.fn(),
      }),
    { wrapper: wrapper() },
  ).result;
}

describe("відкат поповнення - хвости", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  it("A1: рядок, створений голою назвою в тому ж пакеті, зникає після відкату", () => {
    seed([]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "сіль", qty: null, unit: null, notes: null },
        { name: "сіль", qty: 1, unit: "кг", notes: null },
      ]);
    });
    expect(result.current.pantryItems.map((x) => x.name)).toEqual(["сіль"]);
    expect(lines.every((l) => l.isNewPosition)).toBe(true);
    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(result.current.pantryItems).toHaveLength(0);
  });

  it("A2: повторний «Повернути» тих самих ліній нічого не віднімає вдруге", () => {
    seed([{ name: "рис", qty: 1000, unit: "г", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });
    // Хтось долив ще: другий відкат не мусить з'їсти чуже.
    act(() => {
      result.current.revertReplenish(lines);
    });
    act(() => {
      result.current.upsertItem("рис 300 г");
    });
    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(result.current.pantryItems.find((x) => x.name === "рис")?.qty).toBe(
      1300,
    );
  });

  it("A3: змінений вимір - нічого не віднімається, відкат рапортує про це", () => {
    seed([{ id: "r1", name: "молоко", qty: 1, unit: "л", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "молоко", qty: 1, unit: "л", notes: null },
      ]);
    });
    act(() => {
      result.current.onSaveItemEdit(0, "молоко", 500, "г");
    });
    let out: { unreverted: number } | undefined;
    appendMock.mockClear();
    act(() => {
      out = result.current.revertReplenish(lines);
    });
    expect(out?.unreverted).toBe(1);
    expect(result.current.pantryItems[0]?.qty).toBe(500);
    // Рядок не змінено - компенсаційної події немає.
    expect(appendMock).not.toHaveBeenCalled();
  });

  it("записує та відкочує одну штуку для покупки без кількості", () => {
    seed([{ id: "r1", name: "яйця", qty: 2, unit: "шт", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];

    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "яйця", qty: null, unit: null, notes: null },
      ]);
    });
    expect(result.current.pantryItems[0]?.qty).toBe(3);
    expect(lines).toEqual([
      expect.objectContaining({ rowId: "r1", addedQty: 1, unit: "шт" }),
    ]);
    expect(appendMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        itemId: "r1",
        kind: "replenish",
        deltaQty: 1,
        unit: "шт",
      }),
    );

    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(result.current.pantryItems[0]?.qty).toBe(2);
    expect(appendMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        itemId: "r1",
        kind: "replenish",
        deltaQty: -1,
        unit: "шт",
      }),
    );
  });

  it("відкладає структуровану позицію з неуточненою одиницею", () => {
    seed([]);
    const result = render();
    const item = {
      name: "арахісова паста",
      qty: 350,
      unit: "шт",
      notes: null,
      ambiguousQty: true,
    };

    act(() => {
      expect(result.current.upsertItemForAutoImport([item])).toEqual([]);
      expect(result.current.upsertItem(item)).toBe(true);
    });
    expect(result.current.pantryItems).toEqual([]);
    expect(result.current.ambiguousPantryItems).toEqual([
      expect.objectContaining(item),
    ]);
    expect(appendMock).not.toHaveBeenCalled();

    act(() => result.current.resolveAmbiguousPantryItem(0, "г"));
    expect(result.current.pantryItems[0]).toMatchObject({
      qty: 350,
      unit: "г",
    });
    expect(appendMock).toHaveBeenCalledOnce();
  });

  it("повертає переміщений рядок і фіксує кількість в обох місцях", () => {
    const row = { id: "tea", name: "чай", qty: 250, unit: "г", notes: null };
    __setNutritionSqliteCacheForTests({
      pantries: [
        { id: "home", name: "Дім", items: [], text: "" },
        { id: "office", name: "Офіс", items: [row], text: "" },
      ],
      activePantryId: "home",
    });
    notifyNutritionSqliteCacheRefresh();
    const result = render();
    act(() =>
      result.current.restoreRow({
        ...row,
        qty: 100,
        pantryId: "home",
        localIdx: 0,
      }),
    );

    expect(result.current.pantryItems).toEqual([
      expect.objectContaining({ id: "tea", pantryId: "home", qty: 100 }),
    ]);
    expect(appendMock.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        itemId: "tea",
        pantryId: "office",
        kind: "adjust",
        absQty: 0,
      }),
      expect.objectContaining({
        itemId: "tea",
        pantryId: "home",
        kind: "adjust",
        absQty: 100,
        unit: "г",
      }),
    ]);
  });

  it("відкат правки не відновлює видалений рядок, а відкат видалення відновлює", () => {
    seed([]);
    const result = render();
    const before = {
      id: "tea",
      name: "чай",
      qty: null,
      unit: null,
      notes: "подарунок",
      pantryId: "home",
      localIdx: 0,
    };
    act(() => result.current.restoreRow(before));
    expect(result.current.pantryItems).toEqual([]);

    act(() => result.current.restoreRow(before, { revive: true }));
    expect(result.current.pantryItems).toEqual([
      expect.objectContaining(before),
    ]);
    expect(appendMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      from: "г",
      added: 250,
      to: "кг",
      actual: 1.25,
      remaining: 1,
      delta: -0.25,
    },
    { from: null, added: 2, to: null, actual: 3, remaining: 1, delta: -2 },
    { from: null, added: 2, to: "г", actual: 3, remaining: 3, delta: null },
  ])(
    "відкат із записаної одиниці $from в актуальну $to",
    ({ from, added, to, actual, remaining, delta }) => {
      seed([]);
      const result = render();
      let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
      act(() => {
        lines = result.current.upsertItemForAutoImport([
          { name: "борошно", qty: added, unit: from, notes: null },
        ]);
      });
      expect(lines).toHaveLength(1);
      act(() => result.current.onSaveItemEdit(0, "борошно", actual, to));
      appendMock.mockClear();
      act(() => {
        expect(result.current.revertReplenish(lines)).toEqual({
          unreverted: delta === null ? 1 : 0,
        });
      });

      expect(result.current.pantryItems[0]).toMatchObject({
        qty: remaining,
        unit: to,
      });
      if (delta === null) expect(appendMock).not.toHaveBeenCalled();
      else
        expect(appendMock).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            kind: "replenish",
            deltaQty: delta,
            unit: to,
          }),
        );
    },
  );

  it("A4: відкат віднімає від актуальної кількості, а не від застарілого знімка", () => {
    seed([{ id: "r1", name: "рис", qty: 200, unit: "г", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });
    act(() => {
      // У тому ж тіку: списання (ref ще не бачить його) і відкат.
      result.current.consumePantryItem("рис", 100);
      result.current.revertReplenish(lines);
    });
    expect(result.current.pantryItems.find((x) => x.name === "рис")?.qty).toBe(
      100,
    );
    // Журнал - дельта -500, а не абсолют зі знімка ref.
    const compensations = appendMock.mock.calls
      .map((c) => c[0])
      .filter((e) => e.kind === "replenish" && (e.deltaQty ?? 0) < 0);
    expect(compensations).toHaveLength(1);
    expect(compensations[0]).toMatchObject({
      deltaQty: -500,
      absQty: null,
      unit: "г",
    });
  });
});
