// @vitest-environment jsdom
// Status: Active. Скасування перенесення прийому між днями.
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { addLogEntry, persistNutritionLog } from "../lib/nutritionStorage";
import { clearNutritionSqliteCache } from "../lib/sqliteReader";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite";
import {
  __clearNutritionDualWriteContextForTests,
  nutritionDualWriteIdle,
  registerNutritionDualWriteContext,
} from "../lib/sqliteWriter";
import { useNutritionLog } from "./useNutritionLog";

vi.mock("../../../core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

const sourceDate = "2026-12-23";
const destinationDate = "2026-12-24";
const originalMeal = {
  id: "rice",
  name: "Рис",
  mealType: "lunch",
  time: "12:00",
  macros: { kcal: 160, protein_g: 10, fat_g: 8, carbs_g: 12 },
} as const;

let db: TestSqliteHandle;
let owner: string;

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
  persistNutritionLog(addLogEntry({}, sourceDate, originalMeal));
  await nutritionDualWriteIdle();
});

afterEach(async () => {
  await nutritionDualWriteIdle();
  __clearNutritionDualWriteContextForTests();
  clearNutritionSqliteCache();
  db.close();
});

function rows() {
  return db.db
    .prepare(
      `SELECT id, name, substr(eaten_at, 1, 16) AS eatenAt
       FROM nutrition_meals WHERE deleted_at IS NULL ORDER BY id`,
    )
    .all();
}

function moveMeal(editedKcal?: number) {
  const client = new QueryClient();
  const hook = renderHook(
    () => ({ log: useNutritionLog(), toast: useToast() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      ),
    },
  );
  const { log, toast } = hook.result.current;
  const original = log.nutritionLog[sourceDate]?.meals?.[0];
  if (!original) throw new Error("Прийом відсутній у вихідному дні");
  const meal =
    editedKcal === undefined
      ? original
      : { ...original, macros: { ...original.macros, kcal: editedKcal } };
  act(() => {
    log.handleEditMeal(sourceDate, meal);
    const undo = log.handleMoveMeal(sourceDate, destinationDate, meal);
    toast.success(
      "Страву перенесено.",
      undefined,
      undo && { label: "Скасувати", kind: "undo", onClick: undo },
    );
  });
  const undo = hook.result.current.toast.toasts.at(-1)?.action?.onClick;
  if (!undo) throw new Error("У тості немає дії скасування");
  return { hook, meal, undo };
}

it.each([
  { location: "у відкритій Їжі", leave: false },
  { location: "після виходу з Їжі", leave: true },
])("скасовує перенесення $location", async ({ leave }) => {
  const { hook, undo } = moveMeal();
  await nutritionDualWriteIdle();
  expect(rows()).toEqual([
    { id: "rice", name: "Рис", eatenAt: `${destinationDate}T12:00` },
  ]);

  if (leave) hook.unmount();
  await act(async () => {
    undo();
    await nutritionDualWriteIdle();
  });
  await act(() => nutritionDualWriteIdle());
  expect(rows()).toEqual([
    { id: "rice", name: "Рис", eatenAt: `${sourceDate}T12:00` },
  ]);
  if (!leave)
    expect(
      hook.result.current.log.nutritionLog[sourceDate]?.meals?.[0]?.id,
    ).toBe("rice");
});

it("застаріле скасування перенесення зберігає пізнішу правку", async () => {
  const { hook, meal, undo } = moveMeal();
  await nutritionDualWriteIdle();
  const edited = { ...meal, name: "Рис з овочами", time: "12:35" };
  act(() => hook.result.current.log.handleEditMeal(destinationDate, edited));
  await nutritionDualWriteIdle();
  const expectedRows = [
    { id: "rice", name: edited.name, eatenAt: `${destinationDate}T12:35` },
  ];
  expect(rows()).toEqual(expectedRows);

  await act(async () => {
    undo();
    await nutritionDualWriteIdle();
  });
  await nutritionDualWriteIdle();
  expect(rows()).toEqual(expectedRows);
});

it("скасування перенесення не змінює рядки після зміни акаунта", async () => {
  const { hook, undo } = moveMeal();
  await nutritionDualWriteIdle();
  hook.unmount();
  owner = "user-b";

  await act(async () => {
    undo();
    await nutritionDualWriteIdle();
  });
  expect(rows()).toEqual([
    { id: "rice", name: "Рис", eatenAt: `${destinationDate}T12:00` },
  ]);
});

it("зіставляє скасування з калорійністю, округленою під час запису", async () => {
  const { hook, undo } = moveMeal(160.8);
  await nutritionDualWriteIdle();
  const row = () =>
    db.db
      .prepare(
        "SELECT kcal, substr(eaten_at, 1, 16) AS eatenAt FROM nutrition_meals WHERE id = 'rice'",
      )
      .get();
  expect(row()).toEqual({ kcal: 161, eatenAt: `${destinationDate}T12:00` });

  hook.unmount();
  await act(async () => {
    undo();
    await nutritionDualWriteIdle();
  });
  await nutritionDualWriteIdle();
  expect(row()).toEqual({ kcal: 161, eatenAt: `${sourceDate}T12:00` });
});
