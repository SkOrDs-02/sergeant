// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  markStorageBooting,
  markStorageReady,
} from "../../../core/db/storageReady";
import {
  SHOPPING_PANTRY_MATH_TOGGLE_KEY,
  setShoppingPantryMathEnabled,
  useShoppingPantryMathEnabled,
} from "./shoppingPantryMathToggle";

describe("тумблер «Враховувати комору»", () => {
  beforeEach(() => {
    localStorage.clear();
    markStorageReady();
  });

  it("підтягує вимкнений стан, щойно сховище стало готовим, без стороннього ререндеру", () => {
    markStorageBooting();
    const { result } = renderHook(() => useShoppingPantryMathEnabled());
    // До bootstrap ключа ще немає: тумблер здається увімкненим.
    expect(result.current).toBe(true);
    localStorage.setItem(
      SHOPPING_PANTRY_MATH_TOGGLE_KEY,
      JSON.stringify(false),
    );
    act(() => markStorageReady());
    expect(result.current).toBe(false);
  });

  it("зміна з іншої вкладки (storage-подія) і з цієї вкладки реактивні", () => {
    const { result } = renderHook(() => useShoppingPantryMathEnabled());
    expect(result.current).toBe(true);
    act(() => {
      localStorage.setItem(
        SHOPPING_PANTRY_MATH_TOGGLE_KEY,
        JSON.stringify(false),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: SHOPPING_PANTRY_MATH_TOGGLE_KEY }),
      );
    });
    expect(result.current).toBe(false);
    act(() => setShoppingPantryMathEnabled(true));
    expect(result.current).toBe(true);
  });
});
