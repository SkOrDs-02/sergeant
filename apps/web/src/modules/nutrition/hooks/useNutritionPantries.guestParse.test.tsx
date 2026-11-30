// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Списком» для гостя: гейт стоїть лише заради AI-виклику, тож без акаунта
 * розбір іде на пристрої локальним парсером, а не впирається в «Ця дія
 * працює після входу». Свідомо БЕЗ `vi.mock` гейта: тут працює справжній
 * `useAccessGuard`, а без `AuthProvider` це й є гість.
 */
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useNutritionPantries } from "./useNutritionPantries";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";

function wrapper() {
  const client = new QueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

function setup(text: string) {
  __setNutritionSqliteCacheForTests({
    pantries: [{ id: "home", name: "Дім", items: [], text }],
    activePantryId: "home",
  });
  notifyNutritionSqliteCacheRefresh();
  const setDenial = vi.fn();
  const setErr = vi.fn();
  const hook = renderHook(
    () =>
      useNutritionPantries({
        setBusy: vi.fn(),
        setErr,
        setStatusText: vi.fn(),
        setDenial,
      }),
    { wrapper: wrapper() },
  );
  return { ...hook, setDenial, setErr };
}

describe("розбір «Списком» без акаунта", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
  });

  it("гість: превʼю з локального парсера, без відмови «після входу»", () => {
    const { result, setDenial } = setup("молоко 2 л, гречка");
    act(() => result.current.parsePantry());
    expect(setDenial).not.toHaveBeenCalled();
    expect(result.current.parsePreview?.source).toBe("local");
    expect(result.current.parsePreview?.items.map((i) => i.name)).toEqual([
      "молоко",
      "гречка",
    ]);
  });

  it("гість: нічого не розібрав - зрозуміла помилка, а не відмова", () => {
    const { result, setDenial, setErr } = setup("200 г");
    act(() => result.current.parsePantry());
    expect(setDenial).not.toHaveBeenCalled();
    expect(result.current.parsePreview).toBeNull();
    expect(setErr).toHaveBeenLastCalledWith(
      expect.stringContaining("Не вдалося розібрати"),
    );
  });
});
