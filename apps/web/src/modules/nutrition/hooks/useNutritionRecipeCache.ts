/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { NutritionPage, MenuSubTab } from "../lib/nutritionRouter";
import type { NutritionRecipe } from "./useNutritionUiState";
import { readRecipeCache } from "../lib/recipeCache";
import { stableRecipeId } from "../lib/recipeIds";

interface UseNutritionRecipeCacheArgs {
  activePage: NutritionPage;
  menuSubTab: MenuSubTab;
  recipeCacheKey: string;
  /**
   * Технічна частина ключа (підпис техніки й разового вибору). Коли вона
   * змінилась, а запису під новим ключем немає, показана добірка очищається.
   */
  equipmentKey?: string;
  setRecipes: Dispatch<SetStateAction<NutritionRecipe[]>>;
  setRecipesRaw: Dispatch<SetStateAction<string>>;
  setRecipesTried: Dispatch<SetStateAction<boolean>>;
}

/**
 * Recipes moved to a sub-tab inside the "menu" page. Only read the
 * recipe cache when the menu page is actually showing the recipes
 * tab — avoids touching `localStorage` for users who never open it.
 * Друге місце, де кеш потрібен, - сторінка «Комора» (вкладка «Покупки»
 * бере згенеровані рецепти як джерело списку, 2026-10-01): без читання
 * кеша там вони зʼявлялись лише після візиту в Меню → Рецепти.
 * Cache shape is normalised: `id` is filled via `stableRecipeId` when
 * the raw payload didn't carry one.
 */
export function useNutritionRecipeCache({
  activePage,
  menuSubTab,
  recipeCacheKey,
  equipmentKey = "",
  setRecipes,
  setRecipesRaw,
  setRecipesTried,
}: UseNutritionRecipeCacheArgs): { equipmentChanged: boolean } {
  // Добірку очищено через зміну техніки: генератор показує підказку, поки
  // людина не згенерує нову або не повернеться до добірки з кешу.
  const [equipmentChanged, setEquipmentChanged] = useState(false);
  // Техніка, під яку показана поточна добірка. Оновлюється лише тоді, коли
  // кеш справді синхронізується (екран рецептів або комора), тож зміна техніки
  // на іншій сторінці теж помічається при поверненні.
  const shownEquipmentRef = useRef(equipmentKey);
  useEffect(() => {
    const onRecipesTab = activePage === "menu" && menuSubTab === "recipes";
    if (!onRecipesTab && activePage !== "pantry") return;
    const c = readRecipeCache<Record<string, unknown>>(recipeCacheKey);
    if (c?.recipes?.length) {
      setRecipes(
        c.recipes.map((r) => {
          const rawId = (r as { id?: unknown })?.id;
          return {
            ...r,
            id: rawId ? String(rawId) : stableRecipeId(r),
          };
        }),
      );
      setRecipesRaw(c.recipesRaw || "");
      setRecipesTried(true);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- синхронізація з кешем (зовнішнє сховище) разом із сетерами добірки вище
      setEquipmentChanged(false);
    } else if (shownEquipmentRef.current !== equipmentKey) {
      // Інша техніка й порожній кеш: добірка під попередню техніку на екрані
      // не лишається. Інші налаштування цього не роблять (поведінка як була).
      setRecipes([]);
      setRecipesRaw("");
      setRecipesTried(false);
      setEquipmentChanged(true);
    }
    shownEquipmentRef.current = equipmentKey;
  }, [
    equipmentKey,
    activePage,
    menuSubTab,
    recipeCacheKey,
    setRecipes,
    setRecipesRaw,
    setRecipesTried,
  ]);
  return { equipmentChanged };
}
