/**
 * Last validated: 2026-06-02
 * Status: Active
 *
 * RecipesCard — orchestrator for the recipe-feature UI on the Nutrition
 * Menu tab. Owns the persistence layer (IDB / SQLite overlay) and
 * delegates rendering to the two sub-cards:
 *
 *   • SavedSection   — "Мої рецепти" collapsible list
 *   • GeneratorCard  — prefs form + AI-generated recipe list
 *
 * Split from the original monolithic 600-LoC component in page-audit-08
 * F7 (docs/audits/2026-05-13-page-audit-08-nutrition.md) to comply with
 * Hard Rule #18 (max-lines: 600).
 */
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  deviceDayKey,
  deviceTimeOfDay,
  type Meal,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import {
  deleteSavedRecipe,
  listSavedRecipesOrThrow,
  saveRecipeToBook,
  type SavedRecipe,
} from "../lib/recipeBook";
import {
  buildRecipeLogEntry,
  defaultServingGrams,
  parseGramsInput,
  recipeMeal,
  supportsGramsLogging,
  type LoggableRecipe,
  type RecipeLogMode,
} from "../lib/recipeLogging";
import { RecipeBuilderSheet } from "./RecipeBuilderSheet";
import { getCachedNutritionSqliteState } from "../lib/sqliteReader";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";
import { newMealId } from "../lib/mealId";
import {
  guessMealTypeIdNow,
  parsePortionFactor,
  type RecipeLike,
} from "./RecipesCard.helpers";
import { SavedSection } from "./RecipesCard.SavedSection";
import { GeneratorCard } from "./RecipesCard.Generator";

interface RecipesCardProps {
  busy?: boolean;
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  recommendRecipes: () => void | Promise<void>;
  recipes: RecipeLike[];
  recipesTried?: boolean;
  recipesRaw?: string;
  /** Разовий вибір «сьогодні готую в…»; живе в `NutritionApp`, не в prefs. */
  preferredEquipment?: string | null | undefined;
  onPreferredEquipmentChange?: ((value: string | null) => void) | undefined;
  err?: string | null;
  fmtMacro: (v: unknown) => string | number;
  equipmentChanged?: boolean | undefined;
  addMealToLog?: (meal: Meal) => void | Promise<void>;
  selectedDate?: string;
}

export function RecipesCard({
  busy,
  prefs,
  setPrefs,
  recommendRecipes,
  recipes,
  recipesTried,
  recipesRaw,
  preferredEquipment,
  onPreferredEquipmentChange,
  err,
  fmtMacro,
  equipmentChanged,
  addMealToLog,
  selectedDate,
}: RecipesCardProps) {
  const toast = useToast();
  const sqliteCacheTick = useNutritionSqliteReadTick();
  const [saved, setSaved] = useSqliteTickOverlay(
    sqliteCacheTick,
    () => {
      const cache = getCachedNutritionSqliteState();
      if (cache.refreshedAt === null) return undefined;
      return cache.recipes;
    },
    () => [] as SavedRecipe[],
  );
  const [savedBusy, setSavedBusy] = useState(true);
  const [savedError, setSavedError] = useState(false);
  const [portionById, setPortionById] = useState<Record<string, string>>({});
  // Режим логування й грами живуть у стані картки, не в налаштуваннях: між
  // рецептами і сесіями не запамʼятовуються.
  const [logModeById, setLogModeById] = useState<Record<string, RecipeLogMode>>(
    {},
  );
  const [gramsById, setGramsById] = useState<Record<string, string>>({});
  const [builder, setBuilder] = useState<{ recipe: SavedRecipe | null } | null>(
    null,
  );
  const [deleteRecipeConfirm, setDeleteRecipeConfirm] =
    useState<SavedRecipe | null>(null);
  const [openSavedId, setOpenSavedId] = useState<string | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  // Читання можуть накладатися (повтор, збереження, видалення): стан змінює
  // лише останнє з них, інакше запізніла помилка перекриє успішне читання.
  const savedReadSeq = useRef(0);
  useEffect(() => {
    const seq = ++savedReadSeq.current;
    void (async () => {
      const list = await listSavedRecipesOrThrow(200);
      if (seq === savedReadSeq.current) setSaved(list);
    })()
      .catch(() => {
        if (seq === savedReadSeq.current) setSavedError(true);
      })
      .finally(() => {
        if (seq === savedReadSeq.current) setSavedBusy(false);
      });
    return () => {
      savedReadSeq.current += 1;
    };
  }, [setSaved]);

  async function refreshSaved() {
    const seq = ++savedReadSeq.current;
    setSavedBusy(true);
    try {
      const list = await listSavedRecipesOrThrow(200);
      if (seq !== savedReadSeq.current) return;
      setSaved(list);
      setSavedError(false);
    } catch {
      if (seq === savedReadSeq.current) setSavedError(true);
    } finally {
      if (seq === savedReadSeq.current) setSavedBusy(false);
    }
  }

  async function restoreSaved(recipe: SavedRecipe) {
    const restored = await saveRecipeToBook(recipe);
    if (!restored.ok) {
      toast.error(restored.error || "Не вдалося повернути рецепт", undefined, {
        label: "Повторити",
        onClick: () => void restoreSaved(recipe),
      });
      return;
    }
    await refreshSaved();
  }

  async function removeSaved(removed: SavedRecipe) {
    const deleted = await deleteSavedRecipe(removed.id);
    if (deleted)
      setSaved((recipes) => recipes.filter((r) => r.id !== removed.id));
    await refreshSaved();
    if (!deleted) {
      toast.error("Не вдалося видалити рецепт", undefined, {
        label: "Повторити",
        onClick: () => void removeSaved(removed),
      });
      return;
    }
    showUndoToast(toast, {
      msg: `Видалено рецепт «${removed.title}»`,
      onUndo: () => void restoreSaved(removed),
    });
  }

  async function saveOne(r: RecipeLike) {
    const res = await saveRecipeToBook(r);
    if (res.ok) {
      await refreshSaved();
      // Розгортаємо «Мої рецепти» і кажемо про успіх явно: раніше клік по
      // «Зберегти» на згенерованому рецепті не давав ЖОДНОГО видимого
      // фідбеку (секція згорнута, тоста нема, помилка ковталась) і
      // виглядав як «не працює» (бета-фідбек 2026-08-07).
      setSavedOpen(true);
      toast.success(`Рецепт «${res.recipe.title}» збережено`);
    } else {
      toast.error(res.error || "Не вдалося зберегти рецепт", undefined, {
        label: "Повторити",
        onClick: () => void saveOne(r),
      });
    }
  }

  async function addRecipeAsMeal(
    r: RecipeLike | SavedRecipe,
    idKey: string,
  ): Promise<void> {
    if (typeof addMealToLog !== "function") return;
    const key = String(idKey || r?.id || r?.title || "");
    const mode = logModeById[key] ?? "portions";
    const loggable = r as LoggableRecipe;
    const grams = parseGramsInput(
      gramsById[key] ?? String(defaultServingGrams(loggable)),
    );
    // Кнопка в такому стані вимкнена (SavedSection), це лише страховка.
    if (mode === "grams" && supportsGramsLogging(loggable) && grams == null) {
      return;
    }
    const entry = buildRecipeLogEntry(
      loggable,
      mode,
      parsePortionFactor(portionById[key]),
      grams,
    );
    const mealType = guessMealTypeIdNow();
    // Не пишемо поточний час, якщо журнал відкритий не на сьогодні —
    // інакше "вчора 09:30" виглядає як артефакт. Див. H5 з аудиту.
    // ADR-0078 / unification-modules.md #1.25: `selectedDate` — device-local
    // ключ (useNutritionLog), тож порівнюємо і форматуємо час тим самим
    // годинником пристрою, не Kyiv.
    const now = new Date();
    const isToday = !selectedDate || selectedDate === deviceDayKey(now);
    const time = isToday ? deviceTimeOfDay(now) : "";
    await addMealToLog(
      recipeMeal(r?.title, entry, { id: newMealId(), mealType, time }),
    );
  }

  async function saveBuilt(recipe: SavedRecipe) {
    const res = await saveRecipeToBook(recipe);
    if (!res.ok) {
      toast.error(res.error || "Не вдалося зберегти страву", undefined, {
        label: "Повторити",
        onClick: () => void saveBuilt(recipe),
      });
      return;
    }
    await refreshSaved();
    setBuilder(null);
    setSavedOpen(true);
    toast.success(`Страву «${res.recipe.title}» збережено`);
  }

  return (
    <>
      {/* ── Генератор рецептів ── */}
      <GeneratorCard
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
        equipmentChanged={equipmentChanged}
        onSave={(r) => void saveOne(r)}
        onAddToLog={(r, key) => void addRecipeAsMeal(r, key)}
      />

      {/* ── Мої рецепти ── */}
      <SavedSection
        saved={saved}
        savedBusy={savedBusy}
        savedError={savedError}
        onRetry={() => void refreshSaved()}
        savedOpen={savedOpen}
        setSavedOpen={setSavedOpen}
        openSavedId={openSavedId}
        setOpenSavedId={setOpenSavedId}
        portionById={portionById}
        setPortionById={setPortionById}
        logModeById={logModeById}
        setLogModeById={setLogModeById}
        gramsById={gramsById}
        setGramsById={setGramsById}
        onNewDish={() => setBuilder({ recipe: null })}
        onEdit={(r) => setBuilder({ recipe: r })}
        onAddToLog={(r, key) => void addRecipeAsMeal(r, key)}
        onDeleteClick={setDeleteRecipeConfirm}
        fmtMacro={fmtMacro}
      />

      {builder && (
        <RecipeBuilderSheet
          initial={builder.recipe}
          fmtMacro={fmtMacro}
          onClose={() => setBuilder(null)}
          onSave={(r) => void saveBuilt(r)}
        />
      )}

      <ConfirmDialog
        open={!!deleteRecipeConfirm}
        title="Видалити рецепт?"
        description={`Видалити збережений рецепт «${deleteRecipeConfirm?.title || ""}»?`}
        confirmLabel="Видалити"
        danger
        onConfirm={async () => {
          const removed = deleteRecipeConfirm;
          if (removed?.id) await removeSaved(removed);
          setDeleteRecipeConfirm(null);
        }}
        onCancel={() => setDeleteRecipeConfirm(null)}
      />
    </>
  );
}
