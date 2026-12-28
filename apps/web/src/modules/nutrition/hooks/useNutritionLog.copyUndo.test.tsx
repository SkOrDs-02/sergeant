// @vitest-environment jsdom
// Status: Active. «Як учора» після повернення на хаб.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import * as parity from "../lib/sqliteWriter/parity";
import { useNutritionLog } from "./useNutritionLog";
import { useCopyYesterdayMeals } from "./useCopyYesterdayMeals";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite";
import {
  __clearNutritionDualWriteContextForTests,
  registerNutritionDualWriteContext,
  nutritionDualWriteIdle,
} from "../lib/sqliteWriter";
import {
  clearNutritionSqliteCache,
  getCachedNutritionSqliteState,
} from "../lib/sqliteReader";
import { addLogEntry, persistNutritionLog } from "../lib/nutritionStorage";

vi.mock("../../../core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
let db: TestSqliteHandle;
let owner: string;
const today = "2026-12-24";
const yesterday = "2026-12-23";
beforeEach(async () => {
  localStorage.clear();
  clearNutritionSqliteCache();
  db = await createTestSqlite();
  owner = "user-a";
  registerNutritionDualWriteContext({
    getUserId: () => owner,
    getMigrationClient: async () => db.client,
    getNow: () => new Date().toISOString(),
  });
  persistNutritionLog(
    addLogEntry({}, yesterday, {
      id: "rice",
      name: "Рис",
      mealType: "lunch",
      time: "12:00",
      macros: { kcal: 160, protein_g: 10, fat_g: 8, carbs_g: 12 },
    }),
  );
  await nutritionDualWriteIdle();
});
afterEach(async () => {
  await nutritionDualWriteIdle();
  vi.restoreAllMocks();
  __clearNutritionDualWriteContextForTests();
  clearNutritionSqliteCache();
  db.close();
});
const rows = () =>
  db.db
    .prepare(
      "SELECT id FROM nutrition_meals WHERE deleted_at IS NULL ORDER BY id",
    )
    .all();
it.each(["hub", "immediate", "owner", "edited", "two", "two-edited"] as const)(
  "скасування копії прийому з хаба (%s)",
  async (mode) => {
    const multi = mode === "two" || mode === "two-edited";
    if (multi) {
      const log = getCachedNutritionSqliteState().log;
      persistNutritionLog(
        addLogEntry(log, yesterday, {
          ...log[yesterday]!.meals![0]!,
          id: "bread",
          name: "Хліб",
        }),
      );
      await nutritionDualWriteIdle();
    }
    const client = new QueryClient();
    const { result, unmount } = renderHook(
      () => {
        const log = useNutritionLog();
        const toast = useToast();
        return { log, toast, copy: useCopyYesterdayMeals({ log, toast }) };
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>
            <ToastProvider>{children}</ToastProvider>
          </QueryClientProvider>
        ),
      },
    );
    act(() => result.current.log.setSelectedDate(today));
    const original = result.current.log.nutritionLog[yesterday]!.meals!;
    act(() => result.current.copy(original, "lunch"));
    const undo = result.current.toast.toasts.at(-1)?.action?.onClick;
    if (!undo) throw Error("Немає скасування");
    unmount();
    if (mode !== "immediate") {
      await nutritionDualWriteIdle();
      expect(rows()).toHaveLength(multi ? 4 : 2);
    }
    if (mode === "owner") owner = "user-b";
    if (mode === "edited" || mode === "two-edited") {
      const log = getCachedNutritionSqliteState().log;
      const copy = log[today]!.meals![0]!;
      persistNutritionLog({
        ...log,
        [today]: {
          meals: [
            { ...copy, name: "Оновлено" },
            ...log[today]!.meals!.slice(1),
          ],
        },
      });
      await nutritionDualWriteIdle();
    }
    const probe = vi.spyOn(parity, "probeNutritionParity");
    await act(async () => {
      undo();
      await nutritionDualWriteIdle();
    });
    // Скасування ставить видалення в чергу після завершення копіювання.
    await nutritionDualWriteIdle();
    if (multi) {
      expect(rows()).toHaveLength(mode === "two" ? 2 : 3);
      expect(
        getCachedNutritionSqliteState().log[today]?.meals?.map((m) => m.name) ??
          [],
      ).toEqual(mode === "two" ? [] : ["Оновлено"]);
      const checks = await Promise.all(probe.mock.results.map((r) => r.value));
      const count = mode === "two" ? 2 : 3;
      expect(checks.map((check) => check.details.meals)).toMatchObject([
        { ls: count, sqlite: count },
      ]);
      expect({
        lsOnly: 0,
        sqliteOnly: 0,
        ...(checks[0]?.details.meals as object),
      }).toMatchObject({ lsOnly: 0, sqliteOnly: 0 });
      return;
    }
    if (mode === "owner" || mode === "edited") {
      expect(rows()).toHaveLength(2);
      if (mode === "edited")
        expect(
          getCachedNutritionSqliteState().log[today]?.meals?.[0]?.name,
        ).toBe("Оновлено");
    } else expect(rows()).toEqual([{ id: "rice" }]);
  },
);

it.each(["immediate", "saved", "manual", "owner", "edited"])(
  "скасування додавання страви після виходу (%s)",
  async (mode) => {
    const client = new QueryClient();
    const { result, unmount } = renderHook(() => useNutritionLog(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      ),
    });
    act(() => result.current.setSelectedDate(today));
    const log = result.current;
    const meal = {
      ...log.nutritionLog[yesterday]!.meals![0]!,
      id: "planned",
      macroSource:
        mode === "manual" ? ("manual" as const) : ("recipeAI" as const),
    };
    act(() => {
      expect(log.handleAddMeal(meal)).toBe(today);
    });
    unmount();
    if (mode !== "immediate") {
      await nutritionDualWriteIdle();
      expect(rows()).toHaveLength(2);
    }
    if (mode === "owner") owner = "user-b";
    if (mode === "edited") {
      const saved = getCachedNutritionSqliteState().log;
      persistNutritionLog({
        ...saved,
        [today]: { meals: [{ ...meal, name: "Оновлено" }] },
      });
      await nutritionDualWriteIdle();
    }
    log.handleRemoveMeal(today, meal.id);
    await nutritionDualWriteIdle();
    await nutritionDualWriteIdle();
    if (mode === "owner" || mode === "edited") expect(rows()).toHaveLength(2);
    else expect(rows()).toEqual([{ id: "rice" }]);
  },
);
