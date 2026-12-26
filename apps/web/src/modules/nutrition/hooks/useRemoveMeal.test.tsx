// @vitest-environment jsdom
/**
 * Видалення запису журналу і «Повернути в комору» (рішення власника
 * 2026-12-26). Справжні провайдер тостів і комора; журнал комори - мок.
 */
import type { Meal } from "@sergeant/nutrition-domain";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return { ...actual, nutritionApi: { parsePantry: vi.fn() } };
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

import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { useNutritionPantries } from "./useNutritionPantries";
import { useMealPantryOffer } from "./useMealPantryOffer";
import { useRemoveMeal } from "./useRemoveMeal";
import { mealPantryReceipts } from "../lib/mealPantryReceipts";
import { appendNutritionPantryEvent } from "../lib/nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";

const appendMock = vi.mocked(appendNutritionPantryEvent);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}

const DAY = "2026-12-26";
const meal = { id: "m1", name: "Рис", amount_g: 150 } as Meal;

type SeedItem = { id: string; name: string; qty: number; unit: string };
const RICE: SeedItem = { id: "r1", name: "Рис", qty: 500, unit: "г" };

function seed(items: SeedItem[], placeId = "home") {
  __setNutritionSqliteCacheForTests({
    pantries: [
      {
        id: placeId,
        name: "Дім",
        items: items.map((x) => ({ ...x, notes: null })),
        text: "",
      },
    ],
    activePantryId: placeId,
  });
  notifyNutritionSqliteCacheRefresh();
}

const log = { handleRemoveMeal: vi.fn(), handleRestoreMeal: vi.fn() };

function renderHarness() {
  return renderHook(
    () => {
      const toast = useToast();
      const pantry = useNutritionPantries({
        setBusy: vi.fn(),
        setErr: vi.fn(),
        setStatusText: vi.fn(),
        setDenial: vi.fn(),
      });
      const offer = useMealPantryOffer(toast, {
        items: pantry.pantryItems,
        consume: pantry.consumePantryItem,
        revert: pantry.revertConsume,
      });
      const remove = useRemoveMeal({
        log,
        toast,
        pantry: {
          canRevert: pantry.canRevertConsume,
          revert: pantry.revertConsume,
        },
      });
      return { toast, pantry, offer, remove };
    },
    { wrapper },
  );
}

type Harness = ReturnType<typeof renderHarness>["result"];

const items = (r: Harness) =>
  r.current.pantry.pantries.find((p) => p.id === "home")?.items ?? [];
const live = (r: Harness, label: string) =>
  r.current.toast.toasts.find((t) => !t.leaving && t.action?.label === label);
/** Як тап у контейнері тостів: дія, потім закриття. */
const tap = (r: Harness, label: string) =>
  act(() => {
    const toast = live(r, label)!;
    toast.action!.onClick();
    r.current.toast.dismiss(toast.id);
  });
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

const RETURN = "Повернути в комору";

function consume(r: Harness, grams = 150, mealId: string | null = "m1") {
  act(() => {
    r.current.pantry.consumePantryItem("Рис", grams, mealId);
  });
}

/** Видалити запис і дочекатися, поки тост «Запис видалено» зникне. */
function removeAndWait(r: Harness) {
  act(() => {
    r.current.remove(DAY, meal);
  });
  expect(live(r, RETURN)).toBeUndefined();
  wait(6_000);
}

describe("useRemoveMeal", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    seed([RICE]);
  });
  afterEach(() => vi.useRealTimers());

  it("пізнє видалення пропонує повернути; без тапу комора не змінюється", () => {
    const { result: r } = renderHarness();
    act(() => {
      r.current.offer([meal]);
    });
    tap(r, "Списати");
    expect(items(r)[0]).toMatchObject({ qty: 350 });
    expect(appendMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "consume", mealId: "m1" }),
    );
    wait(60_000);

    removeAndWait(r);
    expect(log.handleRemoveMeal).toHaveBeenCalledWith(
      DAY,
      meal,
      expect.any(Number),
    );
    expect(live(r, RETURN)?.msg).toMatch(
      /^Під цей запис з комори списано 150\sг: Рис\.$/,
    );
    expect(items(r)[0]).toMatchObject({ qty: 350 });
    wait(20_000);
    expect(live(r, RETURN)).toBeUndefined();
    expect(items(r)[0]).toMatchObject({ qty: 350 });
  });

  it("повертає рівно раз, навіть після подвійного тапу", () => {
    const { result: r } = renderHarness();
    consume(r);
    removeAndWait(r);
    const action = live(r, RETURN)!.action!;
    act(() => {
      action.onClick();
    });
    act(() => {
      action.onClick();
    });
    expect(items(r)[0]).toMatchObject({ qty: 500 });
    expect(mealPantryReceipts("m1")).toEqual([]);
  });

  it("звʼязок переживає перезапуск застосунку", () => {
    const first = renderHarness();
    consume(first.result);
    first.unmount();
    seed([{ ...RICE, qty: 350 }]);
    const { result: r } = renderHarness();
    removeAndWait(r);
    tap(r, RETURN);
    expect(items(r)[0]?.qty).toBe(500);
  });

  it("запис повернули в журнал - пропозиції немає, звʼязок лишається", () => {
    const { result: r } = renderHarness();
    consume(r);
    act(() => {
      r.current.remove(DAY, meal);
    });
    tap(r, "Повернути");
    wait(6_000);
    expect(log.handleRestoreMeal).toHaveBeenCalledWith(DAY, meal);
    expect(live(r, RETURN)).toBeUndefined();
    expect(mealPantryReceipts("m1")).toHaveLength(1);
  });

  it("списання без запису (давніше) за назвою не вгадується", () => {
    const { result: r } = renderHarness();
    consume(r, 150, null);
    removeAndWait(r);
    expect(live(r, RETURN)).toBeUndefined();
  });

  it("уже повернуте через тост списання вдруге не пропонується", () => {
    const { result: r } = renderHarness();
    act(() => {
      r.current.offer([meal]);
    });
    tap(r, "Списати");
    tap(r, "Повернути");
    expect(items(r)[0]?.qty).toBe(500);
    wait(10_000);
    removeAndWait(r);
    expect(live(r, RETURN)).toBeUndefined();
  });

  it("вичерпаний продукт повертається окремою позицією", () => {
    seed([{ ...RICE, qty: 100 }]);
    const { result: r } = renderHarness();
    consume(r);
    expect(items(r)).toHaveLength(0);
    removeAndWait(r);
    tap(r, RETURN);
    expect(items(r)).toEqual([
      expect.objectContaining({ name: "Рис", qty: 100, unit: "г" }),
    ]);
  });

  it("не пропонує повернення вичерпаного продукту у видалене місце", () => {
    seed([{ ...RICE, qty: 100 }], "custom");
    const { result: r } = renderHarness();
    consume(r, 100);
    expect(mealPantryReceipts(meal.id)[0]?.after).toBeNull();
    act(() => r.current.pantry.beginDeletePantry("custom"));
    act(() => r.current.pantry.onConfirmDeletePantry());
    removeAndWait(r);
    expect(live(r, RETURN)).toBeUndefined();
  });

  it("повторно звіряє місце на тап, якщо його видалили після показу тоста", () => {
    seed([{ ...RICE, qty: 100 }], "custom");
    const { result: r } = renderHarness();
    consume(r, 100);
    removeAndWait(r);
    expect(live(r, RETURN)).toBeDefined();
    act(() => r.current.pantry.beginDeletePantry("custom"));
    act(() => r.current.pantry.onConfirmDeletePantry());
    const before = r.current.pantry.pantries;
    expect(before.some((p) => p.id === "custom")).toBe(false);
    appendMock.mockClear();
    tap(r, RETURN);
    expect(r.current.pantry.pantries).toEqual(before);
    expect(appendMock).not.toHaveBeenCalled();
    expect(mealPantryReceipts(meal.id)).toHaveLength(1);
  });

  it("продукт тепер в інших одиницях - не пропонуємо", () => {
    const { result: r } = renderHarness();
    consume(r);
    act(() => {
      seed([{ ...RICE, qty: 2, unit: "уп" }]);
    });
    removeAndWait(r);
    expect(live(r, RETURN)).toBeUndefined();
    expect(items(r)[0]).toMatchObject({ qty: 2, unit: "уп" });
  });

  it("кілька списань під один запис пропонуються по черзі", () => {
    const { result: r } = renderHarness();
    consume(r, 150);
    consume(r, 50);
    removeAndWait(r);
    tap(r, RETURN);
    expect(items(r)[0]?.qty).toBe(450);
    wait(500);
    tap(r, RETURN);
    expect(items(r)[0]?.qty).toBe(500);
  });
});
