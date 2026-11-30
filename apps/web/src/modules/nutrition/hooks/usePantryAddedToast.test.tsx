// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePantryAddedToast } from "./usePantryAddedToast";

describe("usePantryAddedToast", () => {
  it("додано + лягло окремим рядком = один зведений тост", () => {
    const toast = { success: vi.fn(() => 1), info: vi.fn(() => 1) };
    const { result } = renderHook(() => usePantryAddedToast(toast as never));
    result.current.pantryRef.current = {
      pantries: [{ id: "home", name: "Дім" }],
      pantryItems: [],
    } as never;
    result.current.onPantryItemsAdded(
      [{ name: "Кава", pantryId: "home" }],
      [{ name: "Кава", qty: 200, unit: "г", notes: null }],
    );
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.info).not.toHaveBeenCalled();
    const msg = (toast.success.mock.calls[0] as unknown as [string])[0];
    expect(msg).toMatch(/Дім: додано/);
    expect(msg).toMatch(/Кава 200 г/);
    expect(msg).toMatch(/окремим рядком/);
    // Частини зведеного тосту розділені крапкою, а не склеєні.
    expect(msg).toMatch(/додано «Кава»\. «Кава 200 г» не злилось/);
  });
});
