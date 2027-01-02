// @vitest-environment jsdom
/**
 * W1-PANTRY-APPEND, СТАДІЯ 2 — пʼять мутаторів `useNutritionPantries.ts`
 * мають емітити ledger-подію ПАРАЛЕЛЬНО старому запису `qty`. Тест не йде
 * крізь реальний SQLite-пайплайн (важко піднімати заради самого факту
 * виклику) — мокає `appendNutritionPantryEvent`/`backfillNutritionPantryCheckpoints`
 * з `nutritionStorage.ts` і перевіряє, з яким payload-ом кожен мутатор їх
 * кличе. Старий запис `qty` лишається окремо покритий
 * `useNutritionPantries.consume.test.tsx` / `.crud.test.tsx`.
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
import { nutritionApi } from "@shared/api";

// Гейт доступу не предмет цього тесту: пропускає все.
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

import { applyReceiptToPantry, buildReceiptPantryRows } from "../lib/receiptPantry";
import { pantryPayload } from "../lib/remoteActionsHelpers";
import { useNutritionPantries } from "./useNutritionPantries";
import {
  appendNutritionPantryEvent,
  type NutritionPantryEventSnapshot,
} from "../lib/nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";

const appendMock = vi.mocked(appendNutritionPantryEvent);

function makeWrapper() {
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
function seedPantries(items: any[]) {
  __setNutritionSqliteCacheForTests({
    pantries: [{ id: "home", name: "Дім", items, text: "" }],
    activePantryId: "home",
  });
  notifyNutritionSqliteCacheRefresh();
}

function renderHarness() {
  const { result } = renderHook(
    () =>
      useNutritionPantries({
        setBusy: vi.fn(),
        setErr: vi.fn(),
        setStatusText: vi.fn(),
        setDenial: vi.fn(),
      }),
    { wrapper: makeWrapper() },
  );
  return result;
}

function lastEvent(): NutritionPantryEventSnapshot {
  expect(appendMock).toHaveBeenCalledTimes(1);
  return appendMock.mock.calls[0]![0];
}

describe("useNutritionPantries — ledger-подія на кожен з пʼяти мутаторів", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  it("upsertItem → 'replenish' з deltaQty = кількість, що додається", () => {
    seedPantries([]);
    const result = renderHarness();
    act(() => {
      result.current.upsertItem("рис 500 г");
    });
    const ev = lastEvent();
    expect(ev.kind).toBe("replenish");
    expect(ev.deltaQty).toBe(500);
    expect(ev.absQty).toBeNull();
    expect(ev.unit).toBe("г");
    expect(ev.source).toBe("manual");
    expect(ev.pantryId).toBe("home");
  });

  it("upsertItem без qty (гола назва) НЕ емітить подію", () => {
    seedPantries([]);
    const result = renderHarness();
    act(() => {
      result.current.upsertItem("сіль");
    });
    expect(appendMock).not.toHaveBeenCalled();
  });

  it("removeItem → чекпойнт 'adjust' на absQty=0", () => {
    seedPantries([{ name: "рис", qty: 500, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => result.current.removeItem("рис"));
    const ev = lastEvent();
    expect(ev.kind).toBe("adjust");
    expect(ev.absQty).toBe(0);
    expect(ev.deltaQty).toBeNull();
    expect(ev.source).toBe("manual");
  });

  it("removeItemAt → чекпойнт 'adjust' на absQty=0, за іменем позиції на idx", () => {
    seedPantries([{ name: "гречка", qty: 300, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => result.current.removeItemAt(0));
    const ev = lastEvent();
    expect(ev.kind).toBe("adjust");
    expect(ev.absQty).toBe(0);
    expect(ev.itemKey).toBe("гречка");
  });

  it("чек → виправлення запасу → план → списання порції без зміни чека", () => {
    seedPantries([]);
    const items = [{ id: 1, name: "Рис", qty: 0.8, priceKopiykas: 6400 }];
    const rows = buildReceiptPantryRows({items, pantries: []}).filter(row => row.checked);
    const receipt = { receiptId: 901, purchasedAt: "2026-12-14T10:00:00Z", rows, source: "manual" as const };
    expect(applyReceiptToPantry(receipt).ok).toBe(true);
    expect(applyReceiptToPantry(receipt).ok).toBe(false);
    const result = renderHarness();
    const stock = result.current.effectiveItems[0];
    expect(stock).toMatchObject({ qty: 0.8, unit: "кг" });
    act(() => result.current.onSaveItemEdit(0, "Рис", 750, "г"));
    expect(pantryPayload(result.current.effectiveItems, "prefer", 50)).toMatchObject([{qty: 750, unit: "г"}]);
    act(() => { result.current.consumePantryItem("Рис", 120); });
    expect(result.current.effectiveItems[0]?.qty).toBe(630);
    expect(items[0]?.qty).toBe(0.8);
    expect(appendMock.mock.calls.map(([event]) => event.kind)).toEqual(["replenish", "adjust", "consume"]);
  });

  it("onSaveItemEdit → чекпойнт 'adjust' на введену кількість", () => {
    seedPantries([{ name: "цукор", qty: 200, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => result.current.onSaveItemEdit(0, "цукор", 750, "г"));
    const ev = lastEvent();
    expect(ev.kind).toBe("adjust");
    expect(ev.absQty).toBe(750);
    expect(ev.deltaQty).toBeNull();
    expect(ev.unit).toBe("г");
  });

  it("onSaveItemEdit із очищеною кількістю (null) НЕ емітить подію", () => {
    seedPantries([{ name: "цукор", qty: 200, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => result.current.onSaveItemEdit(0, "цукор", null, "г"));
    expect(appendMock).not.toHaveBeenCalled();
  });

  it("consumePantryItem → 'consume' з deltaQty = -(реально списана кількість)", () => {
    seedPantries([{ name: "рис", qty: 500, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => {
      result.current.consumePantryItem("рис", 120);
    });
    const ev = lastEvent();
    expect(ev.kind).toBe("consume");
    expect(ev.deltaQty).toBe(-120);
    expect(ev.absQty).toBeNull();
    expect(ev.source).toBe("meal_log");
    expect(ev.unit).toBe("г");
  });

  it("consumePantryItem на невідому позицію НЕ емітить подію", () => {
    seedPantries([{ name: "рис", qty: 100, unit: "г", notes: null }]);
    const result = renderHarness();
    act(() => {
      result.current.consumePantryItem("гречка", 50);
    });
    expect(appendMock).not.toHaveBeenCalled();
  });
});

describe("useNutritionPantries - відкат поповнення (revertReplenish)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  function qtyOf(
    result: ReturnType<typeof renderHarness>,
    name: string,
  ): number | null | undefined {
    return result.current.pantryItems.find((x) => x.name === name)?.qty;
  }

  it("віднімає рівно додане, видаляє створену імпортом позицію і пише дельту журналу", () => {
    seedPantries([{ name: "рис", qty: 200, unit: "г", notes: null }]);
    const result = renderHarness();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
        { name: "гречка", qty: 1000, unit: "г", notes: null },
      ]);
    });
    expect(qtyOf(result, "рис")).toBe(700);
    appendMock.mockClear();

    act(() => {
      result.current.revertReplenish(lines);
    });

    expect(qtyOf(result, "рис")).toBe(200);
    expect(result.current.pantryItems.some((x) => x.name === "гречка")).toBe(
      false,
    );
    const deltaByKey = Object.fromEntries(
      appendMock.mock.calls.map(([ev]) => [ev.itemKey, ev.deltaQty]),
    );
    expect(deltaByKey).toEqual({ рис: -500, гречка: -1000 });
    expect(appendMock.mock.calls.every(([ev]) => ev.kind === "replenish")).toBe(
      true,
    );
  });

  it("не йде в мінус, якщо продукт устигли спожити", () => {
    seedPantries([{ name: "рис", qty: 200, unit: "г", notes: null }]);
    const result = renderHarness();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });
    act(() => {
      result.current.consumePantryItem("рис", 600);
    });
    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(qtyOf(result, "рис")).toBe(0);
  });

  it("відкочує лінії двох чеків на той самий продукт одним викликом", () => {
    seedPantries([{ name: "рис", qty: 200, unit: "г", notes: null }]);
    const result = renderHarness();
    let first: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    let second: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      first = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 500, unit: "г", notes: null },
      ]);
    });
    act(() => {
      second = result.current.upsertItemForAutoImport([
        { name: "рис", qty: 300, unit: "г", notes: null },
      ]);
    });
    expect(qtyOf(result, "рис")).toBe(1000);
    act(() => {
      result.current.revertReplenish([...first, ...second]);
    });
    expect(qtyOf(result, "рис")).toBe(200);
  });

  it("прибирає доданий варіант, тож наступне доливання не повертає відкочене", () => {
    const earlier = {
      name: "Молоко",
      qty: 500,
      unit: "мл",
      addedAt: "2026-09-20",
    };
    seedPantries([
      { name: "молоко", qty: 500, unit: "мл", notes: null, sources: [earlier] },
    ]);
    const result = renderHarness();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        {
          name: "молоко",
          qty: 874,
          unit: "мл",
          notes: null,
          sources: [
            { name: "Молоко", qty: 874, unit: "мл", addedAt: "2026-09-29" },
          ],
        },
      ]);
    });
    expect(qtyOf(result, "молоко")).toBe(1374);
    act(() => {
      result.current.revertReplenish(lines);
    });
    expect(qtyOf(result, "молоко")).toBe(500);
    expect(
      result.current.pantryItems.find((x) => x.name === "молоко")?.sources,
    ).toHaveLength(1);

    act(() => {
      result.current.upsertItemForAutoImport([
        {
          name: "молоко",
          qty: 200,
          unit: "мл",
          notes: null,
          sources: [
            { name: "Молоко", qty: 200, unit: "мл", addedAt: "2026-09-30" },
          ],
        },
      ]);
    });
    expect(qtyOf(result, "молоко")).toBe(700);
  });

  it("покупка, яку злиття відкинуло як дубль, не пише поповнення і не дає лінії", () => {
    const bought = {
      name: "Молоко",
      qty: 874,
      unit: "мл",
      addedAt: "2026-09-29",
    };
    seedPantries([
      { name: "молоко", qty: 874, unit: "мл", notes: null, sources: [bought] },
    ]);
    const result = renderHarness();
    let lines: ReturnType<typeof result.current.upsertItemForAutoImport> = [];
    act(() => {
      lines = result.current.upsertItemForAutoImport([
        {
          name: "молоко",
          qty: 874,
          unit: "мл",
          notes: null,
          sources: [bought],
        },
      ]);
    });
    expect(lines).toEqual([]);
    expect(appendMock).not.toHaveBeenCalled();
    expect(qtyOf(result, "молоко")).toBe(874);
  });
});

describe("useNutritionPantries — журнал не губить подію (ADR-0077)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  function renderWith(
    extra: Partial<Parameters<typeof useNutritionPantries>[0]> = {},
  ) {
    const { result } = renderHook(
      () =>
        useNutritionPantries({
          setBusy: vi.fn(),
          setErr: vi.fn(),
          setStatusText: vi.fn(),
          setDenial: vi.fn(),
          ...extra,
        }),
      { wrapper: makeWrapper() },
    );
    return result;
  }

  it("списання пише 'consume' навіть коли updater відкладено іншим апдейтом у тому ж батчі", () => {
    seedPantries([{ name: "рис", qty: 500, unit: "г", notes: null }]);
    const result = renderWith();
    act(() => {
      // Черга вже не порожня, тож React не обчислює наступний updater
      // одразу: колишні значення, присвоєні всередині нього, не доходили до
      // події журналу.
      result.current.upsertItem("мука 1 кг");
      result.current.consumePantryItem("рис", 200);
    });
    const consume = appendMock.mock.calls
      .map((c) => c[0])
      .find((e) => e.kind === "consume");
    expect(consume).toBeTruthy();
    expect(consume!.deltaQty).toBe(-200);
    expect(consume!.unit).toBe("г");
  });

  it("недобір: позиція 650 г, прийом 1000 г - позиція зникає, подія на 650, недобір іде в колбек", () => {
    seedPantries([{ name: "гречка", qty: 650, unit: "г", notes: null }]);
    const onConsumeShortfall = vi.fn();
    const result = renderWith({ onConsumeShortfall });
    act(() => {
      result.current.consumePantryItem("гречка", 1000);
    });
    const consume = appendMock.mock.calls
      .map((c) => c[0])
      .find((e) => e.kind === "consume");
    expect(consume!.deltaQty).toBe(-650);
    expect(onConsumeShortfall).toHaveBeenCalledTimes(1);
    expect(onConsumeShortfall.mock.calls[0]![0]).toMatchObject({
      itemName: "гречка",
      grams: 350,
      qty: 350,
      unit: "г",
    });
    expect(
      result.current.pantryItems.find((x) => x.name === "гречка"),
    ).toBeUndefined();
  });

  it("квитанція недобору несе реально списане: «Повернути» після повторного додавання не дає зайвого", () => {
    seedPantries([{ name: "гречка", qty: 650, unit: "г", notes: null }]);
    const result = renderWith();
    let ticket: ReturnType<typeof result.current.consumePantryItem>;
    act(() => {
      ticket = result.current.consumePantryItem("гречка", 1000);
    });
    expect(ticket!.receipt!.deducted).toBe(650);
    // Людина знову поклала гречку (позиція вичерпалась і зникла).
    act(() => {
      result.current.upsertItem("гречка 100 г");
    });
    act(() => {
      result.current.revertConsume(ticket!.receipt!);
    });
    const grech = result.current.pantryItems.find((x) => x.name === "гречка");
    expect(grech?.qty).toBe(750);
  });

  it("повне списання без недобору не кличе onConsumeShortfall", () => {
    seedPantries([{ name: "гречка", qty: 650, unit: "г", notes: null }]);
    const onConsumeShortfall = vi.fn();
    const result = renderWith({ onConsumeShortfall });
    act(() => {
      result.current.consumePantryItem("гречка", 650);
    });
    expect(onConsumeShortfall).not.toHaveBeenCalled();
  });

  it("редагування кількості пише 'adjust' зі знімка, а не з updater-а", () => {
    seedPantries([{ name: "рис", qty: 500, unit: "г", notes: null }]);
    const result = renderWith();
    act(() => result.current.editItemAt(0));
    act(() => {
      result.current.upsertItem("мука 1 кг");
      result.current.onSaveItemEdit(0, "Рис", 300, "г");
    });
    const adjust = appendMock.mock.calls
      .map((c) => c[0])
      .find((e) => e.kind === "adjust");
    expect(adjust).toBeTruthy();
    expect(adjust!.absQty).toBe(300);
  });

  it("підтвердження розбору списку пише 'replenish' на кожну позицію з кількістю", async () => {
    seedPantries([]);
    vi.mocked(nutritionApi.parsePantry).mockResolvedValue({
      items: [
        { name: "гречка", qty: 500, unit: "г" },
        { name: "сіль", qty: null, unit: null },
      ],
    } as never);
    const result = renderWith();
    act(() => result.current.setPantryText("гречка 500 г, сіль"));
    await act(async () => {
      result.current.parsePantry();
    });
    await vi.waitFor(() => expect(result.current.parsePreview).not.toBeNull());
    appendMock.mockClear();
    act(() =>
      result.current.confirmParsePreview(result.current.parsePreview!.items),
    );
    expect(appendMock).toHaveBeenCalledTimes(1);
    const ev = appendMock.mock.calls[0]![0];
    expect(ev.kind).toBe("replenish");
    expect(ev.deltaQty).toBe(500);
    expect(ev.unit).toBe("г");
    expect(result.current.pantryItems.map((x) => x.name).sort()).toEqual([
      "гречка",
      "сіль",
    ]);
    expect(result.current.parsePreview).toBeNull();
  });

  it("несумісні одиниці: «кава 200 г» поверх «кава 2 уп» не губиться, лягає окремим рядком з подією і сповіщенням", () => {
    seedPantries([{ name: "кава", qty: 2, unit: "уп", notes: null }]);
    const onItemsAdded = vi.fn();
    const result = renderWith({ onItemsAdded });
    act(() => {
      result.current.upsertItem("кава 200 г");
    });
    const rows = result.current.pantryItems.filter((x) => x.name === "кава");
    expect(rows.map((r) => `${r.qty} ${r.unit}`).sort()).toEqual([
      "2 уп",
      "200 г",
    ]);
    // Один виклик на додавання: «куди лягло» і «лягло окремо» разом.
    expect(onItemsAdded).toHaveBeenCalledTimes(1);
    expect(onItemsAdded.mock.calls[0]![1]![0]).toMatchObject({
      qty: 200,
      unit: "г",
    });
    const ev = lastEvent();
    expect(ev.kind).toBe("replenish");
    expect(ev.deltaQty).toBe(200);
    expect(ev.itemId).toBe(rows.find((r) => r.unit === "г")!.id);
  });
});
