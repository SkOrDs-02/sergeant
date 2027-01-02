import { act, fireEvent, render } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@sergeant/api-client";
import { ApiClientProvider, apiQueryKeys } from "@sergeant/api-client/react";
import { router } from "expo-router";
import type { ComponentProps } from "react";

import { emitNutritionScanPrefill } from "../../lib/nutritionScanBridge";
import { AddMealSheet, type MealSavePayload } from "../AddMealSheet";

jest.mock("../../lib/pickImageJpegForNutritionApi", () => ({
  pickResizeAndReadBase64Jpeg: jest.fn(),
  captureResizeAndReadBase64Jpeg: jest.fn(),
}));

const testUser = {
  user: {
    id: "test-user",
    email: "test@example.com",
    name: "Test User",
    image: null,
    emailVerified: true,
    createdAt: "2026-04-21T00:00:00.000Z",
  },
};

function renderSheet(
  props: {
    onSave?: (meal: MealSavePayload) => void;
    onClose?: () => void;
    initialMeal?: ComponentProps<typeof AddMealSheet>["initialMeal"];
    open?: boolean;
  } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClient.setQueryData(apiQueryKeys.me.current(), testUser);
  const client = createApiClient({
    baseUrl: "http://127.0.0.1",
    fetchImpl: jest.fn() as unknown as typeof fetch,
  });

  return render(
    <ApiClientProvider client={client}>
      <QueryClientProvider client={queryClient}>
        <AddMealSheet
          open={props.open ?? true}
          onClose={props.onClose ?? jest.fn()}
          onSave={props.onSave ?? jest.fn()}
          initialMeal={props.initialMeal}
        />
      </QueryClientProvider>
    </ApiClientProvider>,
  );
}

describe("AddMealSheet manual flow", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("opens barcode scanner with the add-meal return target", () => {
    const { getByTestId } = renderSheet();

    fireEvent.press(getByTestId("add-meal-open-barcode-scan"));

    expect(router.push).toHaveBeenCalledWith({
      pathname: "/(tabs)/nutrition/scan",
      params: { returnTo: "addMeal" },
    });
  });

  it("validates required name and saves a manual meal payload", async () => {
    const onSave = jest.fn();
    const { getByTestId, getByLabelText, findByTestId, queryByTestId } =
      renderSheet({ onSave });

    fireEvent.press(getByTestId("add-meal-source-manual"));
    fireEvent.press(getByTestId("add-meal-save"));

    expect((await findByTestId("add-meal-fill-err")).props.children).toBe(
      "Введи назву страви.",
    );

    fireEvent.changeText(getByTestId("add-meal-name"), " Сирники ");
    fireEvent.changeText(getByLabelText("Ккал"), "420");
    fireEvent.changeText(getByLabelText("Білки г"), "24");
    fireEvent.changeText(getByLabelText("Жири г"), "16");
    fireEvent.changeText(getByLabelText("Вугл г"), "42");
    fireEvent.press(getByLabelText("Обід"));
    fireEvent.press(getByTestId("add-meal-save"));

    expect(queryByTestId("add-meal-fill-err")).toBeNull();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        mealType: "lunch",
        label: "Обід",
        name: "Сирники",
        source: "manual",
        macroSource: "manual",
        macros: {
          kcal: 420,
          protein_g: 24,
          fat_g: 16,
          carbs_g: 42,
        },
      }),
    );
  });

  it.each(["-1", "Infinity", "12,3,1"])(
    "rejects invalid macro input %s",
    async (amount) => {
      const onSave = jest.fn();
      const { getByTestId, getByLabelText, findByTestId } = renderSheet({
        onSave,
      });

      fireEvent.press(getByTestId("add-meal-source-manual"));
      fireEvent.changeText(getByTestId("add-meal-name"), "Каша");
      fireEvent.changeText(getByLabelText("Ккал"), amount);
      fireEvent.press(getByTestId("add-meal-save"));

      expect((await findByTestId("add-meal-fill-err")).props.children).toBe(
        "Некоректне значення КБЖВ.",
      );
      expect(onSave).not.toHaveBeenCalled();
    },
  );

  it("saves decimal-comma macros and leaves unfilled macros unknown", () => {
    const onSave = jest.fn();
    const { getByTestId, getByLabelText } = renderSheet({ onSave });

    fireEvent.press(getByTestId("add-meal-source-manual"));
    fireEvent.changeText(getByTestId("add-meal-name"), "Борщ");
    fireEvent.changeText(getByLabelText("Білки г"), " 12,5 ");
    fireEvent.changeText(getByLabelText("Жири г"), " ");
    fireEvent.changeText(getByLabelText("Вугл г"), "0");
    fireEvent.press(getByTestId("add-meal-save"));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        macros: { kcal: null, protein_g: 12.5, fat_g: null, carbs_g: 0 },
      }),
    );
  });

  it("prefills scanned product data while the sheet is open", async () => {
    const { findByDisplayValue, findByTestId } = renderSheet();

    await act(async () => {
      emitNutritionScanPrefill({
        barcode: "4820000000000",
        partial: true,
        name: "Йогурт",
        kcal: "120",
        protein_g: "5",
        fat_g: "3",
        carbs_g: "18",
        err: "",
      });
    });

    expect(await findByDisplayValue("Йогурт")).toBeTruthy();
    expect(await findByDisplayValue("120")).toBeTruthy();
    expect((await findByTestId("add-meal-fill-err")).props.children).toMatch(
      /часткові дані/i,
    );
  });

  it("saves complete scanned data with the catalog as its macro source", async () => {
    const onSave = jest.fn();
    const sheet = renderSheet({ onSave });
    await act(async () => {
      emitNutritionScanPrefill({
        barcode: "4820000000000",
        partial: false,
        name: "Кефір",
        kcal: "52",
        protein_g: "3.2",
        fat_g: "2.5",
        carbs_g: "4",
        err: "",
      });
    });

    expect(sheet.queryByTestId("add-meal-fill-err")).toBeNull();
    fireEvent.press(sheet.getByTestId("add-meal-save"));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Кефір",
        macroSource: "productDb",
        macros: { kcal: 52, protein_g: 3.2, fat_g: 2.5, carbs_g: 4 },
      }),
    );
  });

  it("returns to the source picker and cancels without saving a draft", () => {
    const onClose = jest.fn();
    const onSave = jest.fn();
    const sheet = renderSheet({ onClose, onSave });
    fireEvent.press(sheet.getByTestId("add-meal-source-manual"));
    fireEvent.changeText(sheet.getByTestId("add-meal-name"), "Салат");
    fireEvent.press(sheet.getByLabelText("Назад до вибору джерела"));
    expect(sheet.queryByTestId("add-meal-save")).toBeNull();
    fireEvent.press(sheet.getByTestId("add-meal-source-manual"));
    fireEvent.press(sheet.getByRole("button", { name: "Скасувати" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("opens an existing meal directly and preserves fractional macros when editing its name", () => {
    const onSave = jest.fn();
    const initialMeal = {
      id: "meal_existing",
      name: "Омлет",
      mealType: "dinner" as const,
      time: "19:30",
      macros: { kcal: 330, protein_g: 22.4, fat_g: 20.25, carbs_g: null },
    };
    const { getByDisplayValue, getByTestId, queryByTestId, rerender } =
      renderSheet({
        onSave,
        initialMeal,
        open: false,
      });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData(apiQueryKeys.me.current(), testUser);
    const client = createApiClient({
      baseUrl: "http://127.0.0.1",
      fetchImpl: jest.fn() as unknown as typeof fetch,
    });

    rerender(
      <ApiClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <AddMealSheet
            open
            onClose={jest.fn()}
            onSave={onSave}
            initialMeal={initialMeal}
          />
        </QueryClientProvider>
      </ApiClientProvider>,
    );

    expect(queryByTestId("add-meal-source-manual")).toBeNull();
    expect(getByDisplayValue("Омлет")).toBeTruthy();
    expect(getByDisplayValue("330")).toBeTruthy();

    fireEvent.changeText(getByTestId("add-meal-name"), "Омлет із сиром");
    fireEvent.press(getByTestId("add-meal-save"));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "meal_existing",
        mealType: "dinner",
        label: "Вечеря",
        name: "Омлет із сиром",
        macros: initialMeal.macros,
      }),
    );
  });
});
