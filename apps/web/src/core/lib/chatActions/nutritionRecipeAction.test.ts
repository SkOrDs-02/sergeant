// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const save = vi.hoisted(() => vi.fn());
vi.mock("../../../modules/nutrition/lib/recipeBook", () => ({
  saveRecipeToBook: save,
}));

import { handleAddRecipe } from "./nutritionRecipeAction";
import {
  handleAsyncChatAction,
  ASYNC_CHAT_ACTION_NAMES,
} from "./serverActions";

beforeEach(() => {
  save.mockReset();
  // logger.warn пише в console.warn; сетап тестів не терпить непідхоплених
  // помилок у консолі.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("add_recipe (async)", () => {
  it("зареєстрований як async-тул", () => {
    expect(ASYNC_CHAT_ACTION_NAMES.has("add_recipe")).toBe(true);
  });

  it("happy: рапортує успіх лише після збереження", async () => {
    let resolve!: (v: { ok: true }) => void;
    save.mockReturnValue(new Promise((r) => (resolve = r)));
    const pending = handleAsyncChatAction({
      name: "add_recipe",
      input: { title: "Борщ", ingredients: ["буряк"], servings: 4 },
    });
    let settled = false;
    void pending?.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    resolve({ ok: true });
    expect(await pending).toContain("збережено");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Борщ", servings: 4 }),
    );
  });

  it("error: збереження повернуло ok:false — не каже «збережено»", async () => {
    save.mockResolvedValue({ ok: false, error: "Не вдалося зберегти рецепт" });
    const out = await handleAddRecipe({
      name: "add_recipe",
      input: { title: "Каша" },
    });
    expect(out).toContain("Не вдалося зберегти");
    expect(out).toContain("НЕ стверджуй");
  });

  it("error: збереження кинуло виняток — те саме", async () => {
    save.mockRejectedValue(new Error("idb"));
    const out = await handleAddRecipe({
      name: "add_recipe",
      input: { title: "Каша" },
    });
    expect(out).toContain("Не вдалося зберегти");
  });

  it("error: порожня назва — без звернення до сховища", async () => {
    const out = await handleAddRecipe({
      name: "add_recipe",
      input: { title: " " },
    });
    expect(out).toContain("назв");
    expect(save).not.toHaveBeenCalled();
  });
});
