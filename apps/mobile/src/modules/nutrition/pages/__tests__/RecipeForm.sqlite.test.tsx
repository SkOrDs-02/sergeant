/** Status: Active. Перевірка форми рецепта після синхронізації SQLite. */
import { act, fireEvent, render } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { Alert } from "react-native";

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { applyPullOp } from "@/core/syncEngine/applyPullOp";
import { refreshCachesAfterPull } from "@/core/syncEngine/refreshCachesAfterPull";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";
import { migrateNutrition } from "../../lib/clientMigrate";
import { getRecipeById, type SavedRecipe } from "../../lib/recipeBookStore";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../lib/sqliteReader";
import { registerNutritionDualWriteContext } from "../../lib/sqliteWriter";
import { RecipeFormPage } from "../RecipeForm";

const mockRouter = { replace: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ presetId: "rcp_sync" }),
}));

it("keeps existing recipes and requires a free ID for the local draft", async () => {
  const db = new Database(":memory:");
  const client: SqliteMigrationClient = {
    exec: (sql) => {
      db.exec(sql);
    },
    run: (sql, params) => {
      db.prepare(sql).run(...(params ?? []));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ) {
      return db.prepare(sql).all(...(params ?? [])) as R[];
    },
  };
  const userId = "recipe-form-user";
  const pulledAt = "2026-12-28T09:00:00.000Z";
  const recipe: SavedRecipe = {
    id: "rcp_sync",
    title: "Рецепт з іншого пристрою",
    ingredients: ["Буряк"],
    steps: ["Зварити"],
    tips: ["Подати теплим"],
    timeMinutes: 45,
    servings: 2,
    macros: { kcal: 220, protein_g: 5, fat_g: 6, carbs_g: 30 },
    createdAt: 1,
    updatedAt: 2,
  };
  const otherRecipe: SavedRecipe = {
    ...recipe,
    id: "rcp_other",
    title: "Інший рецепт",
    ingredients: ["Картопля"],
  };
  const unregister = registerNutritionDualWriteContext({
    getUserId: () => userId,
    getMigrationClient: async () => client,
    getNow: () => "2026-12-28T09:01:00.000Z",
  });
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

  try {
    await migrateNutrition(client);
    await migrateRoutine(client);
    await refreshNutritionSqliteState(client, userId);
    expect(getRecipeById(recipe.id)).toBeUndefined();

    const { getByTestId } = render(<RecipeFormPage />);
    expect(getByTestId("recipe-form-id").props.value).toBe(recipe.id);
    fireEvent.changeText(getByTestId("recipe-form-title"), "Моя чернетка");
    fireEvent.changeText(getByTestId("recipe-form-ing"), "Морква");

    for (const [index, pulledRecipe] of [recipe, otherRecipe].entries()) {
      expect(
        await applyPullOp(
          client,
          {
            id: index + 1,
            table: "nutrition_recipes",
            op: "insert",
            client_ts: pulledAt,
            server_ts: pulledAt,
            origin_device_id: "other-device",
            row: {
              id: pulledRecipe.id,
              user_id: userId,
              name: pulledRecipe.title,
              data_json: JSON.stringify(pulledRecipe),
            },
          },
          userId,
          "this-device",
        ),
      ).toBe("applied");
    }
    await refreshCachesAfterPull(
      client,
      userId,
      new Set(["nutrition_recipes"]),
    );
    expect(getRecipeById(recipe.id)).toEqual(recipe);
    expect(getRecipeById(otherRecipe.id)).toEqual(otherRecipe);

    await act(async () => {
      fireEvent.press(getByTestId("recipe-form-save"));
    });

    const stored = await refreshNutritionSqliteState(client, userId);
    expect(stored.recipes).toHaveLength(2);
    expect(stored.recipes).toEqual(
      expect.arrayContaining([recipe, otherRecipe]),
    );
    expect(alert).toHaveBeenCalledWith(
      "Рецепт із цим ID уже є",
      "Зміни ID, щоб зберегти чернетку окремо.",
    );
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(getByTestId("recipe-form-title").props.value).toBe("Моя чернетка");
    expect(getByTestId("recipe-form-ing").props.value).toBe("Морква");

    fireEvent.changeText(getByTestId("recipe-form-id"), ` ${otherRecipe.id} `);
    await act(async () => {
      fireEvent.press(getByTestId("recipe-form-save"));
    });

    const afterSecondCollision = await refreshNutritionSqliteState(
      client,
      userId,
    );
    expect(afterSecondCollision.recipes).toHaveLength(2);
    expect(afterSecondCollision.recipes).toEqual(
      expect.arrayContaining([recipe, otherRecipe]),
    );
    expect(alert).toHaveBeenCalledTimes(2);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(getByTestId("recipe-form-title").props.value).toBe("Моя чернетка");
    expect(getByTestId("recipe-form-ing").props.value).toBe("Морква");

    fireEvent.changeText(getByTestId("recipe-form-id"), "rcp_my_draft");
    await act(async () => {
      fireEvent.press(getByTestId("recipe-form-save"));
    });
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/(tabs)/nutrition/recipe/[id]",
      params: { id: "rcp_my_draft" },
    });
    expect(getRecipeById(recipe.id)).toEqual(recipe);
    expect(getRecipeById(otherRecipe.id)).toEqual(otherRecipe);
    expect(getRecipeById("rcp_my_draft")).toMatchObject({
      title: "Моя чернетка",
      ingredients: ["Морква"],
    });
  } finally {
    alert.mockRestore();
    unregister();
    clearNutritionSqliteCache();
    db.close();
  }
}, 20_000);
