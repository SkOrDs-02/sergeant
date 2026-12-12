// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

interface FakeFood {
  id: string;
  name: string;
  brand: string;
  per100: { kcal: number; protein_g: number; fat_g: number; carbs_g: number };
}

const mem = vi.hoisted(() => ({
  local: [] as unknown[],
  remote: [] as unknown[],
  remoteFails: false,
  favorites: [] as string[],
  hydrated: true,
}));

vi.mock("../../../shared/api", () => ({
  foodSearchApi: {
    search: vi.fn(async () => {
      if (mem.remoteFails) throw new Error("offline");
      return { products: mem.remote };
    }),
  },
}));
vi.mock("../../../modules/nutrition/lib/foodDb/foodDb", () => ({
  searchFoods: vi.fn(async () => [...mem.local]),
  getFoodById: vi.fn(
    async (id: string) =>
      (mem.local as FakeFood[]).find((f) => f.id === id) ?? null,
  ),
}));
vi.mock("../../../modules/nutrition/lib/foodDb/seedFoodsOnce", () => ({
  ensureSeedFoodsOnce: vi.fn(async () => true),
}));
vi.mock("../../../modules/nutrition/lib/favoriteFoods", () => ({
  resolveFavoriteFoods: vi.fn(async (ids: Iterable<string>) =>
    [...ids].flatMap((id) =>
      (mem.local as FakeFood[]).filter((f) => f.id === id),
    ),
  ),
}));
vi.mock("../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadLatestNutritionPrefs: vi.fn(() => ({ favoriteFoodIds: mem.favorites })),
  patchNutritionPrefs: vi.fn((patch: { favoriteFoodIds?: string[] }) => {
    if (!mem.hydrated) return false;
    mem.favorites = patch.favoriteFoodIds ?? [];
    return true;
  }),
}));

import { handleAsyncChatAction } from "./serverActions";
import type { ChatAction, ChatActionResult } from "./types";

const buckwheat: FakeFood = {
  id: "gen_buckwheat",
  name: "Гречка",
  brand: "",
  per100: { kcal: 343, protein_g: 13.3, fat_g: 3.4, carbs_g: 71.5 },
};

async function run(
  action: ChatAction,
): Promise<{ result: string; undo?: () => void }> {
  const out: ChatActionResult | undefined = await handleAsyncChatAction(action);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}

beforeEach(() => {
  mem.local = [buckwheat];
  mem.remote = [];
  mem.remoteFails = false;
  mem.favorites = [];
  mem.hydrated = true;
});

describe("query_foods", () => {
  it("віддає id, КБЖВ на 100 г і позначку улюбленого", async () => {
    mem.favorites = ["gen_buckwheat"];
    const { result } = await run({
      name: "query_foods",
      input: { query: "гречка" },
    });
    expect(result).toContain("Гречка (id:gen_buckwheat)");
    expect(result).toContain("343 ккал");
    expect(result).toContain("на 100 г, улюблений");
  });

  it("добирає онлайн-хіти без дублів і не падає, коли онлайн мовчить", async () => {
    mem.remote = [
      { id: "gen_buckwheat", name: "Гречка", brand: null, per100: {} },
      {
        id: "off_1",
        name: "Гречка Хортиця",
        brand: "Хортиця",
        per100: { kcal: 330, protein_g: 12, fat_g: 3, carbs_g: 68 },
      },
    ];
    const ok = await run({ name: "query_foods", input: { query: "гречка" } });
    expect(ok.result).toContain("Продукти (2)");
    expect(ok.result).toContain("Гречка Хортиця (Хортиця) (id:off_1)");
    mem.remoteFails = true;
    const down = await run({ name: "query_foods", input: { query: "гречка" } });
    expect(down.result).toContain("онлайн-база не відповіла");
  });

  it("порожній запит і нуль збігів кажуть це прямо", async () => {
    expect(
      (await run({ name: "query_foods", input: { query: " " } })).result,
    ).toContain("Потрібен запит");
    mem.local = [];
    expect(
      (await run({ name: "query_foods", input: { query: "кіноа" } })).result,
    ).toContain("не знайдено");
  });
});

describe("favorite_food", () => {
  it("add і remove міняють список, undo повертає попередній", async () => {
    const add = await run({
      name: "favorite_food",
      input: { action: "add", food_id: "gen_buckwheat" },
    });
    expect(add.result).toContain("додано");
    expect(mem.favorites).toEqual(["gen_buckwheat"]);
    add.undo?.();
    expect(mem.favorites).toEqual([]);

    mem.favorites = ["gen_buckwheat"];
    const rm = await run({
      name: "favorite_food",
      input: { action: "remove", food_id: "gen_buckwheat" },
    });
    expect(rm.result).toContain("прибрано");
    expect(mem.favorites).toEqual([]);
    rm.undo?.();
    expect(mem.favorites).toEqual(["gen_buckwheat"]);
  });

  it("повторне add і remove відсутнього не чіпають список", async () => {
    mem.favorites = ["gen_buckwheat"];
    const again = await run({
      name: "favorite_food",
      input: { action: "add", food_id: "gen_buckwheat" },
    });
    expect(again.result).toContain("уже в улюблених");
    expect(again.undo).toBeUndefined();
    const miss = await run({
      name: "favorite_food",
      input: { action: "remove", food_id: "nope" },
    });
    expect(miss.result).toContain("не було");
    expect(mem.favorites).toEqual(["gen_buckwheat"]);
  });

  it("list, відсутній food_id і негідратовані prefs не рапортують успіх", async () => {
    expect(
      (await run({ name: "favorite_food", input: { action: "list" } })).result,
    ).toContain("немає");
    mem.favorites = ["gen_buckwheat"];
    expect(
      (await run({ name: "favorite_food", input: { action: "list" } })).result,
    ).toContain("Гречка (id:gen_buckwheat)");
    expect(
      (await run({ name: "favorite_food", input: { action: "add" } })).result,
    ).toContain("food_id");
    mem.hydrated = false;
    const early = await run({
      name: "favorite_food",
      input: { action: "remove", food_id: "gen_buckwheat" },
    });
    expect(early.result).toContain("завантажуються");
    expect(early.undo).toBeUndefined();
    expect(mem.favorites).toEqual(["gen_buckwheat"]);
  });
});
