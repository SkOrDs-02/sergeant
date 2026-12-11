import { describe, expect, it, vi } from "vitest";
import { createNutritionEndpoints } from "./nutrition";
import type { HttpClient } from "../httpClient";

describe("nutrition: спільний кеш категорій", () => {
  it("resolveCategoryCache шле назви на канонічний шлях, без списку користувача", async () => {
    const post = vi.fn(async () => ({ catalogVersion: 1, entries: [] }));
    const endpoints = createNutritionEndpoints({
      post,
    } as unknown as HttpClient);

    await endpoints.resolveCategoryCache({ names: ["Нут", "Горох"] });

    expect(post).toHaveBeenCalledWith("/api/nutrition/category-cache/resolve", {
      names: ["Нут", "Горох"],
    });
  });

  it("resolveCategoryCache пробрасує signal", async () => {
    const post = vi.fn(
      async (_path: string, _body?: unknown, _opts?: unknown) => ({}),
    );
    const endpoints = createNutritionEndpoints({
      post,
    } as unknown as HttpClient);
    const signal = new AbortController().signal;

    await endpoints.resolveCategoryCache({ names: ["Нут"] }, { signal });

    expect(post.mock.calls[0]?.[2]).toEqual({ signal });
  });

  it("categoryCacheMirror без параметрів читає з нульового курсора", async () => {
    const get = vi.fn(async () => ({
      catalogVersion: 1,
      entries: [],
      nextCursor: null,
    }));
    const endpoints = createNutritionEndpoints({
      get,
    } as unknown as HttpClient);

    await endpoints.categoryCacheMirror();

    expect(get).toHaveBeenCalledWith("/api/nutrition/category-cache", {
      query: { afterMs: 0, afterName: "" },
      signal: undefined,
    });
  });

  it("categoryCacheMirror передає курсор, ліміт і signal", async () => {
    const get = vi.fn(async (_path: string, _opts?: unknown) => ({}));
    const endpoints = createNutritionEndpoints({
      get,
    } as unknown as HttpClient);
    const signal = new AbortController().signal;

    await endpoints.categoryCacheMirror({
      afterMs: 1_764_583_260_456,
      afterName: "нут",
      limit: 100,
      signal,
    });

    expect(get).toHaveBeenCalledWith("/api/nutrition/category-cache", {
      query: { afterMs: 1_764_583_260_456, afterName: "нут", limit: 100 },
      signal,
    });
  });
});
