// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for the meal-sheet `useBarcodeLookup` hook.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookupFoodByBarcodeMock = vi.fn();
const bindBarcodeToFoodMock = vi.fn();
const bindIfFreeMock = vi.fn();
const lookupProductMock = vi.fn();

vi.mock("../../lib/foodDb/foodDb", () => ({
  lookupFoodByBarcode: (...a: unknown[]) => lookupFoodByBarcodeMock(...a),
  bindBarcodeToFood: (...a: unknown[]) => bindBarcodeToFoodMock(...a),
  bindBarcodeToFoodIfFree: (...a: unknown[]) => bindIfFreeMock(...a),
}));

const shareFoodMock = vi.fn();
vi.mock("../../lib/sharedProducts", () => ({
  isShareableBarcode: (code: string | null | undefined) =>
    typeof code === "string" && !code.startsWith("2"),
  shareFood: (...a: unknown[]) => shareFoodMock(...a),
}));

vi.mock("../../hooks/useBarcodeProduct", () => ({
  useBarcodeProductLookup: () => lookupProductMock,
}));

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return actual;
});

import { ApiError } from "@shared/api";
import { useBarcodeLookup } from "./useBarcodeLookup";

function deferredResponse() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(pickedFood: { id?: string } | null = null) {
  const setPickedFood = vi.fn();
  const setPickedGrams = vi.fn();
  const setForm = vi.fn();
  const { result, rerender } = renderHook(
    ({ open }) =>
      useBarcodeLookup({
        open,
        pickedFood: pickedFood as never,
        setPickedFood,
        setPickedGrams,
        setForm,
      }),
    { initialProps: { open: true } },
  );
  return { result, rerender, setPickedFood, setPickedGrams, setForm };
}

beforeEach(() => {
  lookupFoodByBarcodeMock.mockReset();
  bindBarcodeToFoodMock.mockReset();
  bindIfFreeMock.mockReset();
  lookupProductMock.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("handleBarcodeLookup", () => {
  // N9: нутрієнти приїжджають тим самим викликом, що й КБЖВ, і мають
  // дійти до картки. Прокидання йде повз `fakeFood` (той типізований як
  // `FoodProduct` і лягає в локальну базу), тож перевіряємо саме те, що
  // потрапило в `setPickedFood`.
  it("прокидає нутрієнти у вʼюмодель картки", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue({
      name: "Хліб",
      brand: "Київхліб",
      kcal_100g: 250,
      protein_100g: 8,
      fat_100g: 3,
      carbs_100g: 48,
      servingGrams: 50,
      source: "off",
      nutrients: {
        fiber_100g: 2.7,
        sugars_100g: 4.4,
        saturatedFat_100g: 0.3,
        salt_100g: 1.2,
        alcohol_100g: null,
      },
    });
    const { result, setPickedFood } = setup();
    await act(async () => {
      await result.current.handleBarcodeLookup("4820010840443");
    });
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({
        nutrients: expect.objectContaining({ fiber_100g: 2.7 }),
      }),
    );
  });

  // Джерело без нутрієнтів не має класти в картку порожній обʼєкт: той
  // сказав би «дані є, просто порожні», і рядок відрендерився б самими
  // тире. Ключа не повинно бути взагалі.
  it("не ставить ключ `nutrients`, коли джерело їх не дало", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue({
      name: "Щось",
      brand: null,
      kcal_100g: 100,
      protein_100g: 1,
      fat_100g: 1,
      carbs_100g: 1,
      servingGrams: null,
      source: "upcitemdb",
    });
    const { result, setPickedFood } = setup();
    await act(async () => {
      await result.current.handleBarcodeLookup("4820010840443");
    });
    const picked = setPickedFood.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(picked).toBeDefined();
    expect("nutrients" in picked).toBe(false);
  });

  it("no-ops for an empty code", async () => {
    const { result } = setup();
    await result.current.handleBarcodeLookup("  ");
    expect(lookupFoodByBarcodeMock).not.toHaveBeenCalled();
  });

  it("uses a local DB hit and picks it", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue({
      id: "food_1",
      name: "Локальний",
      defaultGrams: 120,
    });
    const { result, setPickedFood, setPickedGrams } = setup();
    await result.current.handleBarcodeLookup("4820000000001");
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({ id: "food_1" }),
    );
    expect(setPickedGrams).toHaveBeenCalledWith("120");
  });

  it("falls back to remote lookup and fills the form", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue({
      name: "Молоко",
      brand: "Бренд",
      kcal_100g: 52,
      protein_100g: 3,
      fat_100g: 2.5,
      carbs_100g: 5,
      servingGrams: 200,
      partial: false,
    });
    const { result, setPickedFood, setForm } = setup();
    await result.current.handleBarcodeLookup("4820000000002");
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({ id: "barcode_4820000000002", name: "Молоко" }),
    );
    expect(setForm).toHaveBeenCalled();
  });

  it("часткова відповідь (назва без КБЖВ): картка не привʼязується, нулів немає, notice «partial»", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue({
      name: "Снек",
      brand: "Бренд",
      partial: true,
    });
    const { result, setPickedFood, setForm } = setup();
    await act(async () => {
      await result.current.handleBarcodeLookup("4820000000003");
    });
    expect(setPickedFood).not.toHaveBeenCalled();
    expect(setForm).not.toHaveBeenCalled();
    expect(result.current.barcodeNotice).toEqual({
      kind: "partial",
      code: "4820000000003",
      name: "Снек",
      brand: "Бренд",
    });
  });

  it("два скани поспіль: пізня відповідь першого не перезаписує другий", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    let resolveFirst: (v: unknown) => void = () => {};
    lookupProductMock.mockImplementation((code: string) =>
      code === "4820000000011"
        ? new Promise((resolve) => {
            resolveFirst = resolve;
          })
        : Promise.resolve({
            name: "Другий",
            brand: null,
            kcal_100g: 100,
            protein_100g: 1,
            fat_100g: 1,
            carbs_100g: 1,
          }),
    );
    const { result, setPickedFood } = setup();
    let first!: Promise<void>;
    act(() => {
      first = result.current.handleBarcodeLookup("4820000000011");
    });
    await act(async () => {
      await result.current.handleBarcodeLookup("4820000000022");
    });
    await act(async () => {
      resolveFirst({
        name: "Перший",
        brand: null,
        kcal_100g: 50,
        protein_100g: 1,
        fat_100g: 1,
        carbs_100g: 1,
      });
      await first;
    });
    expect(setPickedFood).toHaveBeenCalledTimes(1);
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Другий" }),
    );
  });

  it.each([false, true])(
    "відкидає відповідь старого скану після закриття аркуша (відкрито знову: %s)",
    async (reopen) => {
      lookupFoodByBarcodeMock.mockResolvedValue(null);
      const remote = deferredResponse();
      lookupProductMock.mockReturnValueOnce(remote.promise);
      const { result, rerender, setPickedFood, setPickedGrams, setForm } =
        setup();
      let pending: Promise<void> | undefined;
      await act(async () => {
        pending = result.current.handleBarcodeLookup("4820000000011");
      });
      expect(lookupProductMock).toHaveBeenCalledExactlyOnceWith(
        "4820000000011",
      );

      rerender({ open: false });
      if (reopen) rerender({ open: true });

      await act(async () => {
        remote.resolve({ name: "Продукт старого скану", kcal_100g: 75 });
        await pending;
      });
      expect(setPickedFood).not.toHaveBeenCalled();
      expect(setPickedGrams).not.toHaveBeenCalled();
      expect(setForm).not.toHaveBeenCalled();
      expect(result.current.barcodeNotice).toBeNull();
    },
  );

  it("закритий аркуш не запускає мережевий пошук після пізньої відповіді локального каталогу", async () => {
    const local = deferredResponse();
    lookupFoodByBarcodeMock.mockReturnValueOnce(local.promise);
    const { result, rerender } = setup();
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = result.current.handleBarcodeLookup("4820000000011");
    });
    rerender({ open: false });
    await act(async () => {
      local.resolve(null);
      await pending;
      await result.current.handleBarcodeLookup("4820000000022");
    });

    expect(lookupFoodByBarcodeMock).toHaveBeenCalledExactlyOnceWith(
      "4820000000011",
    );
    expect(lookupProductMock).not.toHaveBeenCalled();
  });

  it("пізня помилка першого скану не підміняє локальний результат другого", async () => {
    lookupFoodByBarcodeMock.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: "local-2",
      name: "Другий продукт",
    });
    const remote = deferredResponse();
    lookupProductMock.mockReturnValueOnce(remote.promise);
    const { result, setPickedFood, setPickedGrams } = setup();
    let first: Promise<void> | undefined;
    await act(async () => {
      first = result.current.handleBarcodeLookup("4820000000011");
    });
    await act(async () => {
      await result.current.handleBarcodeLookup("4820000000022");
    });
    await act(async () => {
      remote.reject(new Error("Пізня відповідь відсутня"));
      await first;
    });
    expect(setPickedFood).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "local-2" }),
    );
    expect(setPickedGrams).toHaveBeenCalledExactlyOnceWith("100");
    expect(result.current.barcodeStatus).toBe("Знайдено");
    expect(result.current.barcodeNotice).toBeNull();
  });

  it("reports product-not-found as a distinct not-found notice (404, not a 503 text blob)", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue(null);
    const { result, setPickedFood } = setup();
    await act(async () => {
      await result.current.handleBarcodeLookup("4820000000004");
    });
    expect(setPickedFood).not.toHaveBeenCalled();
    expect(result.current.barcodeNotice).toEqual({
      kind: "not-found",
      code: "4820000000004",
    });
  });

  it("reports a 503 (upstreams down) as unavailable — distinct from not-found", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockRejectedValue(
      new ApiError({
        kind: "http",
        message: "upstreams down",
        url: "/api/barcode",
        status: 503,
      }),
    );
    const { result, setPickedFood } = setup();
    await act(async () => {
      await result.current.handleBarcodeLookup("4820000000010");
    });
    expect(setPickedFood).not.toHaveBeenCalled();
    expect(result.current.barcodeNotice).toEqual({
      kind: "unavailable",
      code: "4820000000010",
    });
  });

  it("reports an incomplete remote product (no name)", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue({ name: "" });
    const { result, setPickedFood } = setup();
    await result.current.handleBarcodeLookup("4820000000005");
    expect(setPickedFood).not.toHaveBeenCalled();
  });

  it("handles an offline ApiError from remote lookup", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    const onLineSpy = vi
      .spyOn(navigator, "onLine", "get")
      .mockReturnValue(false);
    lookupProductMock.mockRejectedValue(
      new ApiError({ kind: "network", message: "off", url: "/api/barcode" }),
    );
    const { result, setPickedFood } = setup();
    await result.current.handleBarcodeLookup("4820000000006");
    expect(setPickedFood).not.toHaveBeenCalled();
    onLineSpy.mockRestore();
  });

  it("handles an http ApiError from remote lookup", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockRejectedValue(
      new ApiError({
        kind: "http",
        message: "x",
        url: "/api/barcode",
        status: 500,
        body: { error: "Сервер" },
      }),
    );
    const { result, setPickedFood } = setup();
    await result.current.handleBarcodeLookup("4820000000007");
    expect(setPickedFood).not.toHaveBeenCalled();
  });

  it("handles a generic error from remote lookup", async () => {
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockRejectedValue(new Error("weird"));
    const { result, setPickedFood } = setup();
    await result.current.handleBarcodeLookup("4820000000008");
    expect(setPickedFood).not.toHaveBeenCalled();
  });
});

describe("handleBarcodeBind", () => {
  it("rejects a malformed barcode", async () => {
    const { result } = setup({ id: "food_1" });
    await result.current.handleBarcodeBind("abc");
    expect(bindBarcodeToFoodMock).not.toHaveBeenCalled();
  });

  it("requires a picked food", async () => {
    const { result } = setup(null);
    await result.current.handleBarcodeBind("4820000000001");
    expect(bindBarcodeToFoodMock).not.toHaveBeenCalled();
  });

  it("binds the barcode to the picked food", async () => {
    bindBarcodeToFoodMock.mockResolvedValue(true);
    const { result } = setup({ id: "food_1" });
    await result.current.handleBarcodeBind("4820000000001");
    expect(bindBarcodeToFoodMock).toHaveBeenCalledWith(
      "4820000000001",
      "food_1",
    );
  });
});

describe("незнайдений штрихкод → свій продукт (OD-27 Х-5)", () => {
  const CODE = "4820024700016";
  const own = { id: "food_yogurt", name: "Йогурт", origin: "user" as const };

  async function missed() {
    const view = setup();
    lookupFoodByBarcodeMock.mockResolvedValue(null);
    lookupProductMock.mockResolvedValue(null);
    act(() => view.result.current.setBarcode(CODE));
    await act(async () => {
      await view.result.current.handleBarcodeLookup(CODE);
    });
    return view;
  }

  it("свій збережений продукт: рядок-намір і привʼязка без перезапису", async () => {
    const { result } = await missed();
    expect(result.current.pendingBarcodeBind(own)).toBe(CODE);
    act(() => result.current.bindMissedBarcode(own));
    expect(bindIfFreeMock).toHaveBeenCalledWith(CODE, "food_yogurt");
    expect(bindBarcodeToFoodMock).not.toHaveBeenCalled();
  });

  it("«Скасувати» знімає намір: ні рядка, ні привʼязки", async () => {
    const { result } = await missed();
    act(() => result.current.declineBarcodeBind(own));
    expect(result.current.pendingBarcodeBind(own)).toBeNull();
    act(() => result.current.bindMissedBarcode(own));
    expect(bindIfFreeMock).not.toHaveBeenCalled();
  });

  it("базовий, зовнішній і продукт без origin: рядка немає", async () => {
    const { result } = await missed();
    expect(
      result.current.pendingBarcodeBind({ id: "gen_banan", origin: "seed" }),
    ).toBeNull();
    expect(result.current.pendingBarcodeBind({ id: "off_123" })).toBeNull();
    expect(
      result.current.pendingBarcodeBind({
        id: "gen_x",
        origin: "user",
      }),
    ).toBeNull();
  });

  it("продукт з етикетки привʼязується як раніше, без рядка", async () => {
    const { result } = await missed();
    const created = { id: "food_new", origin: "user" as const, unsaved: true };
    expect(result.current.pendingBarcodeBind(created)).toBeNull();
    act(() => result.current.bindMissedBarcode(created));
    expect(bindBarcodeToFoodMock).toHaveBeenCalledWith(CODE, "food_new");
  });

  it("продукт з галочкою «Поділитися» їде в спільну базу", async () => {
    shareFoodMock.mockResolvedValue({ ok: true });
    const { result } = await missed();
    expect(result.current.shareableBarcode).toBe(CODE);
    const created = {
      id: "food_new",
      origin: "user" as const,
      unsaved: true,
      name: "Йогурт",
      brand: "",
      sharedBarcode: CODE,
      per100: { kcal: 60, protein_g: 5, fat_g: 1.5, carbs_g: 6 },
    };
    act(() => result.current.bindMissedBarcode(created));
    expect(shareFoodMock).toHaveBeenCalledWith(
      CODE,
      expect.objectContaining({ name: "Йогурт" }),
    );
  });

  it("без галочки в спільну базу не їде нічого", async () => {
    const { result } = await missed();
    const created = { id: "food_new", origin: "user" as const, unsaved: true };
    act(() => result.current.bindMissedBarcode(created));
    expect(shareFoodMock).not.toHaveBeenCalled();
  });

  it("без промаху скану рядка немає", () => {
    const { result } = setup();
    expect(result.current.pendingBarcodeBind(own)).toBeNull();
  });
});

describe("partialBarcodeName", () => {
  it("віддає «назва бренд» лише для partial-повідомлення", async () => {
    const { partialBarcodeName } = await import("./partialBarcodeName");
    expect(
      partialBarcodeName({
        kind: "partial",
        code: "1",
        name: "Снек",
        brand: "Бренд",
      }),
    ).toBe("Снек Бренд");
    expect(partialBarcodeName({ kind: "not-found", code: "1" })).toBeNull();
    expect(partialBarcodeName(null)).toBeNull();
  });
});
