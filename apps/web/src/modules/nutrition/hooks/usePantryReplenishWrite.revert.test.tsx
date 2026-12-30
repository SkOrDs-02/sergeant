// @vitest-environment jsdom
/**
 * Відкат поповнення й редагування комори («Повернути»), зміни залишків
 * і відповідні записи у журналі.
 */
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Pantry } from "@sergeant/nutrition-domain";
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

function seed(items: Pantry["items"], extra: Pantry[] = []) {
  __setNutritionSqliteCacheForTests({
    pantries: [{ id: "home", name: "Дім", items, text: "" }, ...extra],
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

  it("після зміни грамів на кілограми відкат і журнал використовують нову одиницю", () => {
    seed([{ id: "r1", name: "рис", qty: 1000, unit: "г", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 250, unit: "г", notes: null },
      ]);
    });
    act(() => {
      result.current.onSaveItemEdit(0, "рис", 1.25, "кг");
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
        deltaQty: -0.25,
        absQty: null,
        unit: "кг",
      }),
    );
  });

  it("відкат видаленого рядка не зачіпає нову однойменну позицію", () => {
    seed([{ id: "r1", name: "рис", qty: 100, unit: "г", notes: null }]);
    const result = render();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 50, unit: "г", notes: null },
      ]);
    });
    expect(lines[0]?.rowId).toBe("r1");
    act(() => {
      result.current.removeItemAt(0);
    });
    act(() => {
      result.current.upsertItem("рис 400 г");
    });
    const [replacement] = result.current.pantryItems;
    expect(replacement).toMatchObject({ name: "рис", qty: 400, unit: "г" });
    expect(replacement?.id).not.toBe("r1");

    appendMock.mockClear();
    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(result.current.pantryItems).toEqual([replacement]);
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
});

describe("відкат редагування рядка комори", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  it("повертає рядок у початкове місце й пише чекпойнти для обох місць", () => {
    seed(
      [{ id: "r1", name: "рис", qty: 250, unit: "г", notes: null }],
      [{ id: "office", name: "Офіс", items: [], text: "" }],
    );
    const result = render();
    const before = result.current.pantryItems[0]!;
    act(() => {
      result.current.onSaveItemEdit(0, "рис", 700, "г", "office");
    });
    expect(result.current.pantryItems[0]).toMatchObject({
      id: "r1",
      pantryId: "office",
      qty: 700,
    });

    appendMock.mockClear();
    act(() => {
      result.current.restoreRow(before);
    });
    expect(result.current.pantryItems).toEqual([before]);
    expect(appendMock.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        itemId: "r1",
        kind: "adjust",
        pantryId: "office",
        deltaQty: null,
        absQty: 0,
        unit: null,
      }),
      expect.objectContaining({
        itemId: "r1",
        kind: "adjust",
        pantryId: "home",
        deltaQty: null,
        absQty: 250,
        unit: "г",
      }),
    ]);
  });

  it("відкат правки пропускає видалений рядок, а відкат видалення повертає його", () => {
    seed([{ id: "r1", name: "рис", qty: 250, unit: "г", notes: null }]);
    const result = render();
    const before = result.current.pantryItems[0]!;
    act(() => {
      result.current.removeItemAt(0);
    });

    appendMock.mockClear();
    act(() => {
      result.current.restoreRow(before);
    });
    expect(result.current.pantryItems).toEqual([]);
    expect(appendMock).not.toHaveBeenCalled();

    act(() => {
      result.current.restoreRow(before, { revive: true });
    });
    expect(result.current.pantryItems).toEqual([before]);
    expect(appendMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ itemId: "r1", kind: "adjust", absQty: 250 }),
    );
  });
});
