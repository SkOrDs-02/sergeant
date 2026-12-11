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

  it("resolveCategoryCache передає прапорець poll у тілі", async () => {
    const post = vi.fn(
      async (_path: string, _body?: unknown, _opts?: unknown) => ({}),
    );
    const endpoints = createNutritionEndpoints({
      post,
    } as unknown as HttpClient);

    await endpoints.resolveCategoryCache({ names: ["Нут"], poll: true });

    expect(post.mock.calls[0]?.[1]).toEqual({ names: ["Нут"], poll: true });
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
});
