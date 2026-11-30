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
   * Підпис списку техніки з налаштувань. Коли він змінився, а запису під новим
   * ключем немає, показана добірка очищається і з'являється підказка.
   */
  equipmentKey?: string;
  /**
   * Разовий вибір «Сьогодні готую в». Його зміна теж очищає добірку, але без
   * підказки: це звичайний порожній стан генератора.
   */
  preferredKey?: string;
  /**
   * Prefs гідратовано й перший pull завершено. До цього ключ техніки це
   * дефолт чи неповні дані: ефект нічого не читає й не очищає, а базу
   * порівняння не ставить. Зміна ключа від гідратації не «зміна техніки».
   */
  equipmentReady?: boolean;
  /**
   * Добірку згенеровано (або взято з кешу): підказка про зміну техніки
   * закрила свою роботу й знімається, щоб наступне очищення (разовий вибір)
   * не підняло її застарілою.
   */
  recipesTried?: boolean;
  /**
   * Скільки рецептів показано зараз. Підказка про зміну техніки має сенс лише
   * коли очищення справді прибрало непорожню добірку: на новому акаунті без
   * жодної генерації нічого не «зникло».
   */
  recipesCount?: number;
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
  preferredKey = "",
  equipmentReady = true,
  recipesTried = false,
  recipesCount = 0,
  setRecipes,
  setRecipesRaw,
  setRecipesTried,
}: UseNutritionRecipeCacheArgs): { equipmentChanged: boolean } {
  // Добірку очищено через зміну техніки: генератор показує підказку, поки
  // людина не згенерує нову або не повернеться до добірки з кешу.
  const [equipmentChanged, setEquipmentChanged] = useState(false);
  // Техніка (список і разовий вибір), під яку показана поточна добірка.
  // Оновлюється лише тоді, коли кеш справді синхронізується (екран рецептів або комора), тож зміна техніки
  // на іншій сторінці теж помічається при поверненні.
  // `null` до гідратації: бази для порівняння ще немає.
  // Генерація (recipesTried стає true) знімає підказку: вона описує порожній
  // стан, спричинений зміною списку, а не будь-який наступний.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- синхронізація прапорця з появою добірки
    if (recipesTried) setEquipmentChanged(false);
  }, [recipesTried]);
  // Актуальна кількість показаних рецептів без перезапуску ефекту синхронізації
  // (інакше кожна генерація перечитувала б кеш).
  const recipesCountRef = useRef(recipesCount);
  useEffect(() => {
    recipesCountRef.current = recipesCount;
  }, [recipesCount]);
  const shownEquipmentRef = useRef<{ list: string; preferred: string } | null>(
    null,
  );
  useEffect(() => {
    if (!equipmentReady) return;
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
    } else if (shownEquipmentRef.current) {
      const shown = shownEquipmentRef.current;
      const listChanged = shown.list !== equipmentKey;
      if (listChanged || shown.preferred !== preferredKey) {
        // Інша техніка й порожній кеш: добірка під попередню техніку на екрані
        // не лишається. Підказка лише коли змінився список з налаштувань;
        // разовий вибір (і його скидання при виході з генератора) це звичайний
        // порожній стан. Інші налаштування цього не роблять (як було).
        // Прапорець не лише ставиться, а й переоцінюється: після генерації він
        // уже знятий, тож разовий вибір його не відновлює; без генерації
        // підказка лишається доречною (добірки під нову техніку немає).
        // Підказка лише коли зміна списку прибрала непорожню добірку.
        const clearedShown = recipesCountRef.current > 0;
        setRecipes([]);
        setRecipesRaw("");
        setRecipesTried(false);
        setEquipmentChanged((prev) => (listChanged && clearedShown) || prev);
      }
    }
    shownEquipmentRef.current = { list: equipmentKey, preferred: preferredKey };
  }, [
    equipmentReady,
    preferredKey,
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
