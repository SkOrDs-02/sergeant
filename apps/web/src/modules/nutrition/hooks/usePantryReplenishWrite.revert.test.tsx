// @vitest-environment jsdom
/**
 * Поповнення комори й відкат («Повернути»): невизначена одиниця, рядок у тому ж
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
import { __resetAmbiguousUnitMemoryForTests } from "../lib/pantryAmbiguousUnitMemory";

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

describe("поповнення комори й відкат", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    __resetAmbiguousUnitMemoryForTests();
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
    expect(appendMock).toHaveBeenCalledExactlyOnceWith(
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
    expect(appendMock).toHaveBeenCalledTimes(2);
    expect(appendMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        itemId: "r1",
        kind: "replenish",
        deltaQty: -1,
        unit: "шт",
      }),
    );
  });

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

  it("просить уточнити одиницю структурованого вводу і запам’ятовує вибір", () => {
    seed([]);
    const result = render();
    const item = {
      name: "Нутелла",
      qty: 350,
      unit: "шт",
      notes: null,
      ambiguousQty: true,
    };

    act(() => {
      result.current.upsertItem(item);
    });

    expect(result.current.pantryItems).toHaveLength(0);
    expect(appendMock).not.toHaveBeenCalled();
    expect(result.current.ambiguousPantryItems).toEqual([
      expect.objectContaining({
        name: "Нутелла",
        qty: 350,
        ambiguousQty: true,
      }),
    ]);

    act(() => {
      result.current.resolveAmbiguousPantryItem(0, "г");
    });
    expect(result.current.ambiguousPantryItems).toHaveLength(0);
    expect(result.current.pantryItems).toEqual([
      expect.objectContaining({ name: "Нутелла", qty: 350, unit: "г" }),
    ]);
    expect(appendMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "replenish", deltaQty: 350, unit: "г" }),
    );

    act(() => {
      result.current.upsertItemForAutoImport([{ ...item, qty: 150 }]);
    });

    expect(result.current.ambiguousPantryItems).toHaveLength(0);
    expect(result.current.pantryItems).toEqual([
      expect.objectContaining({ name: "Нутелла", qty: 500, unit: "г" }),
    ]);
    expect(appendMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "replenish", deltaQty: 150, unit: "г" }),
    );
  });

  it("пропускає невизначену одиницю автоімпорту й зберігає решту пакета", () => {
    seed([]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];

    act(() => {
      lines = result.current.upsertItemForAutoImport([
        {
          name: "Нутелла",
          qty: 350,
          unit: "шт",
          notes: null,
          ambiguousQty: true,
        },
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });

    expect(result.current.ambiguousPantryItems).toHaveLength(0);
    expect(result.current.pantryItems).toEqual([
      expect.objectContaining({ name: "рис", qty: 500, unit: "г" }),
    ]);
    expect(lines).toEqual([
      expect.objectContaining({ itemName: "рис", addedQty: 500, unit: "г" }),
    ]);
    expect(appendMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "replenish", deltaQty: 500, unit: "г" }),
    );
  });

  it("віднімає імпортовану кількість в актуальній сумісній одиниці", () => {
    seed([{ id: "r1", name: "рис", qty: 1000, unit: "г", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];

    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });
    act(() => {
      result.current.onSaveItemEdit(0, "рис", 1.5, "кг");
    });
    appendMock.mockClear();

    act(() => {
      expect(result.current.revertReplenish(lines)).toEqual({ unreverted: 0 });
    });

    expect(result.current.pantryItems[0]).toMatchObject({
      id: "r1",
      qty: 1,
      unit: "кг",
    });
    expect(appendMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        itemId: "r1",
        kind: "replenish",
        deltaQty: -0.5,
        unit: "кг",
      }),
    );
  });

  it.each([0, 250])(
    "повертає ручне поповнення позиції з чека, коли пізніше додали %i г",
    (laterQty) => {
      const purchased = {
        name: "Рис Жасмин",
        qty: 1000,
        unit: "г",
        addedAt: "2026-12-31",
      };
      seed([
        { id: "r1", name: "рис", qty: 1000, unit: "г", sources: [purchased] },
      ]);
      const result = render();
      let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];

      act(() => {
        lines = result.current.upsertItemForAutoImport([
          { name: "рис", qty: 0.5, unit: "кг", notes: null },
        ]);
      });
      expect(lines).toHaveLength(1);
      expect(lines[0]?.addedQty).toBe(500);
      expect(result.current.pantryItems[0]?.qty).toBe(1500);
      if (laterQty > 0) {
        act(() => {
          result.current.upsertItem(`рис ${laterQty} г`);
        });
      }
      appendMock.mockClear();

      act(() => {
        expect(result.current.revertReplenish(lines)).toEqual({
          unreverted: 0,
        });
      });

      expect(result.current.pantryItems[0]).toMatchObject({
        qty: 1000 + laterQty,
        unit: "г",
        sources:
          laterQty > 0
            ? [
                purchased,
                { name: "рис", qty: laterQty, unit: "г", addedAt: null },
              ]
            : [purchased],
      });
      expect(appendMock).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          itemId: "r1",
          kind: "replenish",
          deltaQty: -500,
          unit: "г",
        }),
      );
    },
  );
});
