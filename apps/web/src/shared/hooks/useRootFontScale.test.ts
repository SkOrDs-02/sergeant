// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useRootFontScale } from "./useRootFontScale";

afterEach(() => {
  document.documentElement.style.fontSize = "";
});

describe("useRootFontScale", () => {
  it("стандартний шрифт дає 1, збільшений міняє масштаб на ходу", async () => {
    const { result } = renderHook(() => useRootFontScale());
    expect(result.current).toBe(1);
    await act(async () => {
      document.documentElement.style.fontSize = "32px";
      await Promise.resolve();
    });
    expect(result.current).toBe(2);
  });
});
