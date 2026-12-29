// @vitest-environment jsdom
/**
 * `build_shopping_list` і `add_to_silpo_cart` (рішення власника 2026-12-14):
 * список з тижневого плану чи рецептів з відніманням комори, кошик Сільпо
 * лише з того, що лишилось купити, і чесний звіт про пропущене.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShoppingList } from "@sergeant/nutrition-domain";

const h = vi.hoisted(() => ({
  shoppingListApi: vi.fn(),
  cartPreview: vi.fn(),
  cartApply: vi.fn(),
  list: { categories: [] } as unknown,
  persistShoppingList: vi.fn((next: unknown) => {
    h.list = next;
    return true;
  }),
  pantries: [] as unknown[],
  weekPlan: null as unknown,
  recipes: [] as unknown[],
}));

vi.mock("../../../shared/api", async () => ({
  isApiError: (await import("@sergeant/api-client")).isApiError,
  apiClient: {
    nutrition: { shoppingList: h.shoppingListApi },
    silpo: { cartPreview: h.cartPreview, cartApply: h.cartApply },
  },
}));
vi.mock("../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadPantries: () => h.pantries,
}));
vi.mock("../../../modules/nutrition/lib/planStorage", () => ({
  loadWeekPlan: () => (h.weekPlan ? { plan: h.weekPlan } : null),
}));
vi.mock("../../../modules/nutrition/lib/recipeBook", () => ({
  listSavedRecipes: async () => h.recipes,
}));
vi.mock("../../../modules/nutrition/lib/shoppingListStorage", async (orig) => ({
  ...(await orig<object>()),
  loadShoppingList: () => h.list,
  persistShoppingList: h.persistShoppingList,
}));

import { buildShoppingListChat } from "./shoppingListBuildAction";
import {
  addToSilpoCartChat,
  resolveSilpoCartItems,
  silpoCartConfirmSummary,
} from "./silpoCartAction";
import { summarizeDestructiveToolInput } from "../../hub/chat/destructiveConfirmSummary";
import { requiresConfirmation } from "@sergeant/shared";
import { isFailureResult } from "../hubChatActionCards";
import { destructiveConfirmItems } from "../../hub/chat/destructiveConfirmItems";
import { setShoppingPantryMathEnabled } from "../../../modules/nutrition/lib/shoppingPantryMathToggle";

const WEEK_PLAN = { days: [{ label: "Пн", meals: [] }] };

function item(id: string, name: string, quantity = "", extra = {}) {
  return { id, name, quantity, note: "", checked: false, ...extra };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.list = { categories: [] };
  h.pantries = [];
  h.weekPlan = null;
  h.recipes = [];
  setShoppingPantryMathEnabled(true);
});

describe("build_shopping_list", () => {
  it("складає список з тижневого плану, віднімає комору й лишає ручні позиції", async () => {
    h.weekPlan = WEEK_PLAN;
    h.pantries = [
      {
        id: "home",
        name: "Комора",
        text: "",
        items: [{ name: "Гречка", qty: 1, unit: "кг" }],
      },
    ];
    h.list = {
      categories: [
        {
          name: "Інше",
          items: [item("m1", "Серветки", "", { source: "manual" })],
        },
      ],
    };
    h.shoppingListApi.mockResolvedValue({
      categories: [
        {
          name: "Крупи",
          items: [{ name: "Гречка", quantity: "500 г", note: "" }],
        },
        {
          name: "Молочне",
          items: [{ name: "Молоко", quantity: "2 л", note: "" }],
        },
      ],
      rawText: null,
    });

    const out = await buildShoppingListChat({
      name: "build_shopping_list",
      input: {},
    });

    expect(h.shoppingListApi).toHaveBeenCalledWith(
      expect.objectContaining({
        weekPlan: WEEK_PLAN,
        pantryHandledByClient: true,
      }),
    );
    expect(typeof out).toBe("object");
    const text = typeof out === "string" ? out : out.result;
    expect(text).toContain("з тижневого плану");
    expect(text).toContain("Молоко 2 л");
    expect(text).toContain("Серветки");
    expect(text).toMatch(/Вже є вдома[^:]*: Гречка/);

    const saved = h.list as ShoppingList;
    const names = saved.categories.flatMap((c) => c.items.map((i) => i.name));
    expect(names).toEqual(
      expect.arrayContaining(["Серветки", "Гречка", "Молоко"]),
    );

    // Undo повертає список до виклику.
    if (typeof out !== "string") out.undo?.();
    const restored = (h.list as ShoppingList).categories.flatMap((c) =>
      c.items.map((i) => i.name),
    );
    expect(restored).toEqual(["Серветки"]);
  });

  it("без тижневого плану не кличе сервер і підказує рецепти", async () => {
    const out = await buildShoppingListChat({
      name: "build_shopping_list",
      input: { source: "week_plan" },
    });
    expect(out).toContain("Немає тижневого плану харчування");
    expect(h.shoppingListApi).not.toHaveBeenCalled();
    expect(isFailureResult(out as string, "build_shopping_list")).toBe(true);
  });

  it("з рецептів шле лише знайдені за id", async () => {
    h.recipes = [
      { id: "r1", title: "Борщ", ingredients: ["буряк", "капуста"] },
      { id: "r2", title: "Плов", ingredients: ["рис"] },
    ];
    h.shoppingListApi.mockResolvedValue({
      categories: [
        { name: "Овочі", items: [{ name: "Буряк", quantity: "", note: "" }] },
      ],
      rawText: null,
    });
    const out = await buildShoppingListChat({
      name: "build_shopping_list",
      input: { recipes: ["борщ", "zzz"] },
    });
    expect(h.shoppingListApi).toHaveBeenCalledWith(
      expect.objectContaining({
        recipes: [{ title: "Борщ", ingredients: ["буряк", "капуста"] }],
      }),
    );
    const text = typeof out === "string" ? out : out.result;
    expect(text).toContain("з рецептів «Борщ»");
    expect(text).toContain("Цих рецептів немає в книзі: «zzz»");
    expect(isFailureResult(text, "build_shopping_list")).toBe(false);
  });

  it("порожня відповідь моделі не затирає список", async () => {
    h.weekPlan = WEEK_PLAN;
    h.shoppingListApi.mockResolvedValue({ categories: [], rawText: null });
    const out = await buildShoppingListChat({
      name: "build_shopping_list",
      input: {},
    });
    expect(out).toContain("порожній список");
    expect(h.persistShoppingList).not.toHaveBeenCalled();
  });

  it("вичерпаний ліміт AI каже про ліміт", async () => {
    h.weekPlan = WEEK_PLAN;
    const { ApiError } = await import("@sergeant/api-client");
    h.shoppingListApi.mockRejectedValue(
      new ApiError({
        kind: "http",
        status: 429,
        message: "quota",
        body: { code: "AI_QUOTA" },
        url: "/api/nutrition/shopping-list",
      }),
    );
    const out = await buildShoppingListChat({
      name: "build_shopping_list",
      input: {},
    });
    expect(out).toContain("ліміт AI-дій");
  });
});

function match(
  lagerId: string,
  name: string,
  priceKop: number,
  available = true,
) {
  return {
    lagerId,
    name,
    priceKop,
    oldPriceKop: null,
    available,
    unit: "шт",
    displayRatio: null,
  };
}

describe("add_to_silpo_cart", () => {
  it("потребує згоди людини", () => {
    expect(requiresConfirmation("add_to_silpo_cart")).toBe(true);
  });

  it("без items бере лише «Купити»: вже вдома в кошик не йде", () => {
    h.pantries = [
      {
        id: "home",
        name: "Комора",
        text: "",
        items: [{ name: "Гречка", qty: 2, unit: "кг" }],
      },
    ];
    h.list = {
      categories: [
        {
          name: "Крупи",
          items: [
            item("a", "Гречка", "500 г"),
            item("b", "Молоко", "2"),
            item("c", "Хліб", "", { checked: true }),
          ],
        },
      ],
    };
    expect(resolveSilpoCartItems({})).toEqual([
      { name: "Молоко", quantity: 2 },
    ]);
    // Тумблер «Враховувати комору» вимкнений: як картка, бере все невідмічене.
    setShoppingPantryMathEnabled(false);
    expect(resolveSilpoCartItems({}).map((i) => i.name)).toEqual([
      "Гречка",
      "Молоко",
    ]);
  });

  it("діалог згоди показує той самий перелік", () => {
    const summary = summarizeDestructiveToolInput("add_to_silpo_cart", {
      items: [{ name: "Молоко", quantity: 2 }, { name: "Хліб" }],
    });
    expect(summary).toBe(
      "Товарів: 2. Молоко ×2, Хліб. Вагове кладу за вагою зі списку, без неї 0,5 кг. Оформлення й оплата лишаються в Сільпо.",
    );
    expect(silpoCartConfirmSummary({})).toBe(
      "У списку покупок нічого купувати.",
    );
  });

  it("кладе лише доступне, чесно перелічує пропущене", async () => {
    h.cartPreview.mockResolvedValue({
      results: [
        {
          query: "Молоко",
          matches: [
            match("l0", "Молоко Ферма 2,5%", 4590, false),
            match("l1", "Молоко Галичина 2,5%", 4290),
          ],
          unmatched: false,
        },
        { query: "Кмин", matches: [], unmatched: true },
        {
          query: "Авокадо",
          matches: [match("l2", "Авокадо Хас", 6990, false)],
          unmatched: false,
        },
      ],
    });
    h.cartApply.mockResolvedValue({
      items: [],
      totalKop: 8580,
      cartUrl: null,
    });

    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: {
        items: [
          { name: "Молоко", quantity: 2 },
          { name: "Кмин" },
          { name: "Авокадо" },
        ],
      },
    });

    expect(h.cartApply).toHaveBeenCalledWith([{ lagerId: "l1", quantity: 2 }]);
    expect(out).toContain(
      "Поклав у кошик Сільпо (1): Молоко Галичина 2,5% ×2 шт",
    );
    expect(out).toContain("Без збігу в Сільпо: Кмин");
    expect(isFailureResult(out as string, "add_to_silpo_cart")).toBe(false);
    expect(out).toContain("Немає у твоїй філії, не клав: Авокадо Хас");
    expect(out).toContain("Оформлення й оплата");
  });

  it("перелік закріплюється в момент згоди: зміни списку в тому ж батчі не доїжджають", async () => {
    h.list = {
      categories: [{ name: "Молочне", items: [item("a", "Молоко", "2")] }],
    };
    const tc = { id: "t1", name: "add_to_silpo_cart", input: {} };
    const confirm = destructiveConfirmItems([tc]);
    expect(confirm[0]?.summary).toContain("Молоко ×2");
    // Синхронний add_to_shopping_list того ж батча змінив список після діалогу.
    h.list = {
      categories: [
        {
          name: "Молочне",
          items: [item("a", "Молоко", "2"), item("b", "Сир", "1")],
        },
      ],
    };
    h.cartPreview.mockResolvedValue({
      results: [
        {
          query: "Молоко",
          matches: [match("m1", "Молоко", 4290)],
          unmatched: false,
        },
      ],
    });
    h.cartApply.mockResolvedValue({ items: [], totalKop: 8580, cartUrl: null });
    await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: tc.input as never,
    });
    expect(h.cartPreview).toHaveBeenCalledWith([
      { name: "Молоко", quantity: 2 },
    ]);
  });

  it("закріплений порожній перелік не перераховується на виконанні", async () => {
    const tc = { id: "t1", name: "add_to_silpo_cart", input: {} };
    destructiveConfirmItems([tc]);
    h.list = {
      categories: [{ name: "Молочне", items: [item("a", "Молоко", "2")] }],
    };
    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: tc.input as never,
    });
    expect(out).toContain("Немає що класти в кошик");
    expect(h.cartPreview).not.toHaveBeenCalled();
  });

  it("у батчі з build_shopping_list кошик не наповнюється і згоди не просить", async () => {
    h.list = {
      categories: [{ name: "Молочне", items: [item("a", "Молоко", "2")] }],
    };
    const build = {
      id: "t1",
      name: "build_shopping_list",
      input: { source: "week_plan" },
    };
    const cart = { id: "t2", name: "add_to_silpo_cart", input: {} };
    expect(destructiveConfirmItems([build, cart])).toEqual([]);
    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: cart.input as never,
    });
    expect(out).toContain("список щойно складено");
    expect(isFailureResult(out as string, "add_to_silpo_cart")).toBe(true);
    expect(h.cartPreview).not.toHaveBeenCalled();
    expect(h.cartApply).not.toHaveBeenCalled();
  });

  it("явні items моделі в батчі зі складанням списку йдуть через згоду", () => {
    const build = { id: "t1", name: "build_shopping_list", input: {} };
    const cart = {
      id: "t2",
      name: "add_to_silpo_cart",
      input: { items: [{ name: "Хліб" }] },
    };
    const confirm = destructiveConfirmItems([build, cart]);
    expect(confirm).toHaveLength(1);
    expect(confirm[0]?.summary).toContain("Хліб");
  });

  it("ваговий товар кладе в кілограмах з потреби списку, як аркуш", async () => {
    h.list = {
      categories: [
        {
          name: "Овочі",
          items: [item("a", "Капуста", "300 г"), item("b", "Цибуля", "2")],
        },
      ],
    };
    expect(resolveSilpoCartItems({})).toEqual([
      { name: "Капуста", need: "300 г" },
      { name: "Цибуля", quantity: 2 },
    ]);
    h.cartPreview.mockResolvedValue({
      results: [
        {
          query: "Капуста",
          matches: [
            {
              ...match("k1", "Капуста білоголова", 1990),
              unit: "кг",
              weighted: true,
            },
          ],
          unmatched: false,
        },
        {
          query: "Цибуля",
          matches: [
            { ...match("c1", "Цибуля ріпчаста 1 кг", 3490), weighted: false },
          ],
          unmatched: false,
        },
      ],
    });
    h.cartApply.mockResolvedValue({ items: [], totalKop: 7577, cartUrl: null });

    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: {},
    });

    expect(h.cartPreview).toHaveBeenCalledWith([
      { name: "Капуста" },
      { name: "Цибуля", quantity: 2 },
    ]);
    expect(h.cartApply).toHaveBeenCalledWith([
      { lagerId: "k1", quantity: 0.3 },
      { lagerId: "c1", quantity: 2 },
    ]);
    expect(out).toContain("Капуста білоголова ×0,3 кг");
  });

  it("Сільпо не підключено: нічого не пише й підказує, де підключити", async () => {
    const { ApiError } = await import("@sergeant/api-client");
    h.cartPreview.mockRejectedValue(
      new ApiError({
        kind: "http",
        status: 409,
        message: "not connected",
        body: { code: "SILPO_NOT_CONNECTED" },
        url: "/api/silpo/cart/preview",
      }),
    );
    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: { items: [{ name: "Молоко" }] },
    });
    expect(out).toContain("Сільпо не підключено");
    expect(isFailureResult(out as string, "add_to_silpo_cart")).toBe(true);
    expect(h.cartApply).not.toHaveBeenCalled();
  });

  it("порожній список покупок не кличе Сільпо", async () => {
    const out = await addToSilpoCartChat({
      name: "add_to_silpo_cart",
      input: {},
    });
    expect(out).toContain("Немає що класти в кошик");
    expect(isFailureResult(out as string, "add_to_silpo_cart")).toBe(true);
    expect(h.cartPreview).not.toHaveBeenCalled();
  });
});
