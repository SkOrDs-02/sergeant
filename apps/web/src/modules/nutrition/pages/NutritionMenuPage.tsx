/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction, ReactNode } from "react";
import type { Meal, NutritionPrefs } from "@sergeant/nutrition-domain";
import {
  DataState,
  type DataStateQueryLike,
} from "@shared/components/ui/DataState";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { SectionErrorBoundary } from "@shared/components/ui/SectionErrorBoundary";
import { MyFoodsSheet } from "../components/MyFoodsSheet";
import { DailyPlanCard } from "../components/DailyPlanCard";
import type { PlanMeal } from "../components/DailyPlanMealRow";
import { RecipesCard } from "../components/RecipesCard";
import { SubTabs } from "../components/SubTabs";
import type { useNutritionPantries } from "../hooks/useNutritionPantries";
import type {
  NutritionDayPlan,
  NutritionRecipe,
  NutritionWeekPlan,
} from "../hooks/useNutritionUiState";
import type { MenuSubTab } from "../lib/nutritionRouter";
import type { RecipeCacheEntry } from "../lib/recipeCache";
import { fmtMacro } from "../lib/nutritionFormat";

type PantryController = ReturnType<typeof useNutritionPantries>;

interface NutritionMenuPageProps {
  menuSubTab: MenuSubTab;
  setMenuSubTab: (id: MenuSubTab) => void;
  pantry: PantryController;
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  busy: boolean;
  err: string;
  dayPlan: NutritionDayPlan | null;
  dayPlanBusy: boolean;
  dayPlanQuery: DataStateQueryLike<NutritionDayPlan | null>;
  dayPlanSavedAt: number | null;
  dayPlanLoadingSkeleton: ReactNode;
  fetchDayPlan: (
    mealType: string | null,
    mealIndex?: number,
    mealName?: string,
  ) => void | Promise<void>;
  addMealFromPlan: (meal: PlanMeal) => void | Promise<void>;
  weekPlan: NutritionWeekPlan | null;
  weekPlanRaw: string;
  weekPlanBusy: boolean;
  fetchWeekPlan: () => void | Promise<void>;
  firstRunHint: boolean;
  onDismissFirstRunHint: () => void;
  recommendRecipes: () => void | Promise<void>;
  recipes: NutritionRecipe[];
  recipesTried: boolean;
  recipesRaw: string;
  preferredEquipment?: string | null | undefined;
  onPreferredEquipmentChange?: ((value: string | null) => void) | undefined;
  recipeCacheEntry: RecipeCacheEntry<unknown> | null;
  /** Добірку очищено зміною техніки (підказка в порожньому стані генератора). */
  equipmentChanged?: boolean | undefined;
  wrappedSaveMeal: (meal: Meal) => void | Promise<void>;
  selectedDate: string;
}

export function NutritionMenuPage({
  menuSubTab,
  setMenuSubTab,
  pantry,
  prefs,
  setPrefs,
  busy,
  err,
  dayPlan,
  dayPlanBusy,
  dayPlanQuery,
  dayPlanSavedAt,
  dayPlanLoadingSkeleton,
  fetchDayPlan,
  addMealFromPlan,
  weekPlan,
  weekPlanRaw,
  weekPlanBusy,
  fetchWeekPlan,
  firstRunHint,
  onDismissFirstRunHint,
  recommendRecipes,
  recipes,
  recipesTried,
  recipesRaw,
  preferredEquipment,
  onPreferredEquipmentChange,
  recipeCacheEntry,
  equipmentChanged,
  wrappedSaveMeal,
  selectedDate,
}: NutritionMenuPageProps) {
  // Перший запуск одноразовий: людина вже на сторінці плану, підказки немає.
  useEffect(() => {
    if (firstRunHint) onDismissFirstRunHint();
  }, [firstRunHint, onDismissFirstRunHint]);
  const [myFoodsOpen, setMyFoodsOpen] = useState(false);
  return (
    <SectionErrorBoundary key="page-menu" title="Не вдалось показати «Меню»">
      <div className="flex flex-col gap-7">
        <h1 className="text-style-headline text-text">Меню</h1>
        <div className="space-y-2">
          <SubTabs
            ariaLabel="Розділи меню"
            value={menuSubTab}
            onChange={(id) => setMenuSubTab(id as MenuSubTab)}
            tabs={[
              { id: "plan", label: "План на день" },
              { id: "recipes", label: "Рецепти" },
            ]}
          />
          <div className="flex justify-end">
            <Button
              variant="text"
              size="sm"
              onClick={() => setMyFoodsOpen(true)}
            >
              {messages.nutrition.myFoods.open}
            </Button>
          </div>
        </div>
        <MyFoodsSheet
          open={myFoodsOpen}
          onClose={() => setMyFoodsOpen(false)}
        />
        {menuSubTab === "plan" ? (
          <DataState
            // Є готовий план — не підміняємо його скелетоном на час запиту:
            // заміна однієї страви малює скелетон лише на її місці
            // (`DailyPlanCard`), а повна регенерація лишає старий план видимим.
            query={{
              ...dayPlanQuery,
              // Перша генерація теж малює картку: статус «Генерую план…» зі
              // «Скасувати» і поля цілей живуть у ній, а скелетон плану
              // стоїть усередині (`planSkeleton`), а не замість неї.
              isLoading:
                Boolean(dayPlanQuery.isLoading) && !dayPlan && !dayPlanBusy,
              data: dayPlan ?? (dayPlanBusy ? null : dayPlanQuery.data),
            }}
            skeleton={dayPlanLoadingSkeleton}
            errorAction={
              // R2-UX-18 · The day-plan derives from cached prefs + recipes;
              // when it fails, a full reload rebuilds that state reliably
              // when a bare retry of the query doesn't.
              <Button
                variant="text"
                size="sm"
                onClick={() => window.location.reload()}
              >
                {messages.actions.reload}
              </Button>
            }
          >
            {() => (
              <DailyPlanCard
                prefs={prefs}
                setPrefs={setPrefs}
                pantryItems={pantry.effectiveItems}
                busy={busy}
                dayPlan={dayPlan}
                dayPlanSavedAt={dayPlanSavedAt}
                dayPlanBusy={dayPlanBusy}
                planSkeleton={dayPlanLoadingSkeleton}
                fetchDayPlan={() => fetchDayPlan(null)}
                regenMeal={(mealType, mealIndex, mealName) =>
                  fetchDayPlan(mealType, mealIndex, mealName)
                }
                addMealToLog={addMealFromPlan}
                weekPlan={weekPlan}
                weekPlanRaw={weekPlanRaw}
                weekPlanBusy={weekPlanBusy}
                fetchWeekPlan={fetchWeekPlan}
              />
            )}
          </DataState>
        ) : (
          <RecipesCard
            busy={busy}
            prefs={prefs}
            setPrefs={setPrefs}
            recommendRecipes={recommendRecipes}
            recipes={recipes}
            recipesTried={recipesTried}
            recipesRaw={recipesRaw}
            preferredEquipment={preferredEquipment}
            onPreferredEquipmentChange={onPreferredEquipmentChange}
            err={err}
            fmtMacro={fmtMacro}
            recipeCacheEntry={recipeCacheEntry}
            equipmentChanged={equipmentChanged}
            addMealToLog={wrappedSaveMeal}
            selectedDate={selectedDate}
          />
        )}
      </div>
    </SectionErrorBoundary>
  );
}
