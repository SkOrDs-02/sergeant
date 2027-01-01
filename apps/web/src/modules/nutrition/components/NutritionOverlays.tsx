/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import {
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  todayISODate,
  type Meal,
  type MealTypeId,
  type NutritionPrefs,
  recipeUsesProduct,
} from "@sergeant/nutrition-domain";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  useCopyYesterdayMeals,
  yesterdayMealsOf,
} from "../hooks/useCopyYesterdayMeals";
import { usePhotoQuickSave } from "../hooks/usePhotoQuickSave";
import { useSavedRecipes } from "../hooks/useSavedRecipes";
import type { MealPantryOffer } from "../hooks/useMealPantryOffer";
import type { RemoveMeal } from "../hooks/useRemoveMeal";
import type { MealSaveExtras } from "./meal-sheet/addMealSheetProps";
import { lastFoodPortion } from "../lib/lastFoodPortion";
import type { useToast } from "@shared/hooks/useToast";
import { mealsByTypeForDay } from "../lib/nutritionStats";
import { PantryManagerSheet } from "./PantryManagerSheet";
import { ItemEditSheet } from "./ItemEditSheet";
import {
  focusRestoredPantryRow,
  neighborPantryRowKey,
  pantryListFallback,
  pantryRowButton,
  pantryRowKey,
} from "../lib/pantryRowFocus";
import { PantryRecipesSheet } from "./PantryRecipesSheet";
import { PantryVariantChoiceSheet } from "./PantryVariantChoiceSheet";
import { BarcodeScanner } from "./BarcodeScanner";
import { AddMealSheet } from "./AddMealSheet";
import { MealTypeSheet } from "./MealTypeSheet";
import { AiQuotaPaywall } from "./AiQuotaPaywall";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import type { EditingMealState } from "../hooks/useNutritionUiState";
import type { useNutritionPantries } from "../hooks/useNutritionPantries";
import type { useNutritionLog } from "../hooks/useNutritionLog";
import type { SourceTabId } from "./meal-sheet/SourceTabs";
import {
  useNutritionQuickChips,
  type QuickChip,
} from "../hooks/useNutritionQuickChips";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { quickMealType } from "../lib/quickMealType";
import {
  useFavoritesFirst,
  useNutritionFavorites,
} from "../hooks/useNutritionFavorites";
import {
  markComposeSaved,
  useComposeTelemetry,
} from "../../../core/observability/composeTelemetry";

const t = nutritionPagesMessages.item;

/** Стабільний ключ виміру тертя — той самий на всіх відкриттях шита. */
const NUTRITION_MEAL_COMPOSE_KEY = "nutrition:add-meal";

type PantryController = ReturnType<typeof useNutritionPantries>;
type LogController = ReturnType<typeof useNutritionLog>;
type Toast = ReturnType<typeof useToast>;

interface NutritionOverlaysProps {
  pantry: PantryController;
  log: LogController;
  busy?: boolean;
  pantryScannerOpen: boolean;
  setPantryScannerOpen: Dispatch<SetStateAction<boolean>>;
  handlePantryBarcodeDetected: (barcode: string) => void | Promise<void>;
  editingMeal: EditingMealState | null;
  setEditingMeal: Dispatch<SetStateAction<EditingMealState | null>>;
  wrappedSaveMeal: (
    meal: Meal,
    photoFile?: File | null,
    newDate?: string,
    extras?: MealSaveExtras,
  ) => void | Promise<void>;
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  /** `"photo"` — AddMealSheet відкривається одразу на кроці аналізу фото. */
  addMealInitialStep?: "source" | "photo" | undefined;
  /** Вкладка кроку «Джерело страви»: рядок аркуша «Додати». */
  addMealInitialSourceTab?: SourceTabId | undefined;
  /** Тип прийому, обраний тапом по сегменту hero; `null` — вгадує годинник. */
  addMealInitialMealType?: MealTypeId | null | undefined;
  onQuickAddMeal?: (chip: QuickChip, mealType?: MealTypeId) => void;
  /** Тип прийому, розгорнутий тапом по сегменту hero; `null` — закрито. */
  openMealTypeSheet?: MealTypeId | null | undefined;
  /** «Змінити» з тосту фото-запису: аркуш прийому за сьогодні (Х-2 а). */
  onOpenMealTypeSheet?: ((type: MealTypeId) => void) | undefined;
  onAddMeal?: ((type: MealTypeId) => void) | undefined;
  onCloseMealTypeSheet?: (() => void) | undefined;
  /** Потрібен аркушу прийому — undo після видалення свайпом. */
  toast: Toast;
  /** «Списати … із комори?» після швидких записів (OD-27 Х-4 а). */
  pantryOffer?: MealPantryOffer | undefined;
  onRemoveMeal: RemoveMeal;
  /** Продукт закінчився: назва йде в список покупок. */
  onAddToShopping?: ((name: string) => boolean | void) | undefined;
}

export function NutritionOverlays({
  pantry,
  log,
  busy,
  pantryScannerOpen,
  setPantryScannerOpen,
  handlePantryBarcodeDetected,
  editingMeal,
  setEditingMeal,
  wrappedSaveMeal,
  prefs,
  setPrefs,
  addMealInitialStep,
  addMealInitialSourceTab,
  addMealInitialMealType,
  onQuickAddMeal,
  openMealTypeSheet = null,
  onOpenMealTypeSheet,
  onAddMeal,
  onCloseMealTypeSheet,
  toast,
  pantryOffer,
  onRemoveMeal,
  onAddToShopping,
}: NutritionOverlaysProps) {
  // Тертя запису їжі (`entry_compose_finished`, §6 контракту). Вимір
  // висить на ЄДИНОМУ прапорці відкриття шита, а не на кнопках, які його
  // відкривають: тих кнопок чотири (FAB, quick-chip, журнал, PWA-екшен),
  // і телеметрія в кожній з них розійшлася б із першим же новим входом.
  //
  // `entry_kind` розділяє додавання і редагування: у них різний профіль
  // тертя (в редагуванні поля вже заповнені), і схлопування їх в одне
  // значення зробило б медіану несумісною сама з собою.
  useComposeTelemetry({
    key: NUTRITION_MEAL_COMPOSE_KEY,
    open: log.addMealSheetOpen,
    module: "nutrition",
    entryKind: editingMeal ? "meal_edit" : "meal",
    surface: addMealInitialStep ?? "source",
  });

  // Куди повернути фокус з аркуша, коли рядок, що його відкрив, зник.
  const returnRow = useRef<string | null>(null);
  const focusAfterItemSheet = () => {
    const key = returnRow.current ?? pantry.itemEdit.itemId ?? null;
    returnRow.current = null;
    return pantryRowButton(key) ?? pantryListFallback();
  };

  // Pull міг прибрати чи перенести страву, поки її правка відкрита.
  const canSaveEditedMeal = () => {
    if (!editingMeal?.id || !editingMeal.date) return true;
    const { id, date } = editingMeal;
    if (log.nutritionLog[date]?.meals?.some((m) => m.id === id)) return true;
    log.setAddMealSheetOpen(false);
    setEditingMeal(null);
    toast.warning(nutritionPagesMessages.mealGone);
    return false;
  };

  const takeEditedItem = () => {
    const { itemId, idx } = pantry.itemEdit;
    // Pull міг зсунути позиції, поки аркуш відкритий: адреса це id.
    const at = itemId
      ? pantry.pantryItems.findIndex((item) => item.id === itemId)
      : idx;
    const removed = pantry.pantryItems[at];
    if (!removed) return null;
    const key = pantryRowKey(removed);
    returnRow.current = neighborPantryRowKey(key);
    pantry.removeItemAt(at);
    return {
      key,
      name: removed.name,
      undo: () => {
        returnRow.current = key;
        pantry.restoreRow(removed, { revive: true });
      },
    };
  };

  const removeEditedItem = () => {
    const taken = takeEditedItem();
    pantry.setItemEdit((s) => ({ ...s, open: false }));
    if (!taken) return;
    showUndoToast(toast, {
      msg: t.removed.replace("{name}", taken.name),
      onUndo: () => {
        taken.undo();
        returnRow.current = null;
        // Після рендера: рядок щойно повернувся.
        setTimeout(() => focusRestoredPantryRow(taken.key));
      },
    });
  };

  const saveEditedItem: typeof pantry.onSaveItemEdit = (...args) => {
    const { itemId, name } = pantry.itemEdit;
    if (itemId && !pantry.pantryItems.some((item) => item.id === itemId))
      toast.warning(t.notSaved.replace("{name}", name));
    pantry.onSaveItemEdit(...args);
  };

  const showHalved = (left: string) => {
    // Позиція до збереження: відкат повертає її цілком.
    const { itemId, idx } = pantry.itemEdit;
    // За id, а не за індексом: після синку там може лежати чужий рядок.
    const before = itemId
      ? pantry.pantryItems.find((item) => item.id === itemId)
      : pantry.pantryItems[idx];
    if (!before) return;
    showUndoToast(toast, {
      msg: t.halved.replace("{name}", before.name).replace("{qty}", left),
      onUndo: () => pantry.restoreRow(before),
    });
  };

  // Х-3 (б): частота в прийомі, з яким відкрито аркуш (або за годинником).
  const quickChips = useNutritionQuickChips(
    log.nutritionLog,
    pantry.effectiveItems,
    quickMealType(addMealInitialMealType),
  );

  // Рядки прийому, розгорнутого тапом по сегменту hero. Читаємо журнал
  // НАПРЯМУ, а не приймаємо пропом: видалення свайпом усередині аркуша
  // має зникати з нього ж. День тут завжди СЬОГОДНІШНІЙ (`todayISODate` —
  // той самий, за яким стрічку рахує `NutritionDashboard`), тож
  // `log.selectedDate` журналу до цього аркуша не стосується.
  const mealTypeSheetDate = todayISODate();
  // Після опівночі selectedDate може ще чекати на оновлення дня пристрою.
  const recordDate =
    log.addMealSheetOpen && !editingMeal ? log.getActiveDate() : undefined;
  const mealTypeSheetMeals = openMealTypeSheet
    ? mealsByTypeForDay(log.nutritionLog, mealTypeSheetDate)[openMealTypeSheet]
    : [];

  // Повторюємо той самий прийом за попередню від обраної дату.
  const yesterdayMeals =
    log.addMealSheetOpen && addMealInitialMealType && !editingMeal
      ? yesterdayMealsOf(log, addMealInitialMealType)
      : [];
  const copyYesterday = useCopyYesterdayMeals({ log, toast, pantryOffer });
  const photoQuickSave = usePhotoQuickSave({
    log,
    toast,
    onEdit: onOpenMealTypeSheet,
    pantryOffer,
  });
  // «Мої рецепти» як джерело форми (OD-27 Х-3 в): книга читається, коли
  // аркуш відкрито на новий запис, тож щойно збережений рецепт уже є.
  // Картка продукту комори читає її для «Знайти страву».
  const recipeBook = useSavedRecipes(
    (log.addMealSheetOpen && !editingMeal) || pantry.itemEdit.open,
  );
  const [findFor, setFindFor] = useState<string | null>(null);
  const editedName = pantry.itemEdit.open ? pantry.itemEdit.name : "";
  // Кнопка є лише тоді, коли з продуктом справді є збережена страва.
  const hasRecipe = useMemo(
    () =>
      editedName !== "" &&
      recipeBook.saved.some((r) =>
        recipeUsesProduct(r.ingredients, editedName),
      ),
    [recipeBook.saved, editedName],
  );
  // Х-3 (б): улюблені рецепти вгору «Моїх рецептів» у формі прийому.
  const favorites = useNutritionFavorites(prefs, setPrefs);
  const savedRecipes = useFavoritesFirst(recipeBook.saved, favorites.recipeIds);

  return (
    <>
      <PantryManagerSheet
        open={pantry.pantryManagerOpen}
        onClose={() => pantry.setPantryManagerOpen(false)}
        pantries={pantry.pantries}
        pantryForm={pantry.pantryForm}
        setPantryForm={pantry.setPantryForm}
        busy={busy}
        onSavePantryForm={pantry.onSavePantryForm}
        onBeginCreate={pantry.beginCreatePantry}
        onBeginRename={pantry.beginRenamePantry}
        onBeginDelete={pantry.beginDeletePantry}
        redistributePlan={pantry.redistributePlan}
        onRedistribute={pantry.applyRedistribute}
      />

      {/*
        Видаляються лише ВЛАСНІ місця — три відомі лишаються завжди, бо
        вони адреси автовизначення. Гейт стоїть у хуку
        (`beginDeletePantry`), тут — лише підтвердження.
      */}
      <ConfirmDialog
        open={pantry.confirmDeleteOpen}
        title="Видалити місце?"
        description="Усі продукти в ньому видаляться. Повернути не вийде."
        confirmLabel="Видалити"
        danger
        onConfirm={pantry.onConfirmDeletePantry}
        onCancel={() => pantry.setConfirmDeleteOpen(false)}
      />

      <ItemEditSheet
        itemEdit={pantry.itemEdit}
        setItemEdit={pantry.setItemEdit}
        onClose={() =>
          pantry.setItemEdit((s) => ({
            ...s,
            open: false,
          }))
        }
        onSave={saveEditedItem}
        onRemove={removeEditedItem}
        returnFocusFallback={focusAfterItemSheet}
        onFinish={() => takeEditedItem()?.undo ?? null}
        onHalved={showHalved}
        onFindRecipe={hasRecipe ? () => setFindFor(editedName) : undefined}
        onAddToShopping={
          onAddToShopping &&
          ((name) => {
            const accepted = onAddToShopping(name);
            if (accepted !== false) {
              toast.success(t.inShopping.replace("{name}", name));
            }
            return accepted;
          })
        }
        places={pantry.pantries}
      />

      {findFor !== null && (
        <PantryRecipesSheet
          product={findFor}
          recipes={recipeBook.saved}
          pantryItems={pantry.effectiveItems}
          onClose={() => setFindFor(null)}
        />
      )}

      <PantryVariantChoiceSheet
        choice={pantry.variantChoice}
        onResolve={pantry.resolveVariantChoice}
      />

      {pantryScannerOpen && (
        <BarcodeScanner
          onDetected={handlePantryBarcodeDetected}
          onClose={() => setPantryScannerOpen(false)}
        />
      )}

      <AddMealSheet
        open={log.addMealSheetOpen}
        onClose={() => {
          log.setAddMealSheetOpen(false);
          setEditingMeal(null);
        }}
        onSave={(meal, photoFile, newDate, extras) => {
          // Позначка ДО консюмерського шляху: подію емітить закриття шита
          // (перехід `open` → false), і воно прилітає вже після цього
          // виклику. Без позначки збережений запис пішов би в статистику
          // як `abandoned`.
          markComposeSaved(NUTRITION_MEAL_COMPOSE_KEY);
          return wrappedSaveMeal(meal, photoFile, newDate, extras);
        }}
        canSaveEdit={canSaveEditedMeal}
        initialStep={addMealInitialStep}
        initialSourceTab={addMealInitialSourceTab}
        initialMealType={addMealInitialMealType}
        initialMeal={editingMeal}
        initialDate={editingMeal?.date}
        recordDate={recordDate !== mealTypeSheetDate ? recordDate : undefined}
        yesterdayMeals={yesterdayMeals}
        onCopyYesterday={() => {
          if (addMealInitialMealType && yesterdayMeals.length) {
            copyYesterday(yesterdayMeals, addMealInitialMealType);
            markComposeSaved(NUTRITION_MEAL_COMPOSE_KEY);
          }
        }}
        // Х-1 (б): вага минулого запису продукту — з журналу, без сховища.
        getLastFoodPortion={(foodId) =>
          lastFoodPortion(log.nutritionLog, foodId)
        }
        onPhotoSave={(photo, file) => {
          // Позначка лише за успіху: збій лишає аркуш відкритим.
          const saved = photoQuickSave(photo, file);
          if (saved) markComposeSaved(NUTRITION_MEAL_COMPOSE_KEY);
          return saved;
        }}
        mealTemplates={prefs.mealTemplates || []}
        setPrefs={setPrefs}
        pantryItems={pantry.effectiveItems}
        quickChips={quickChips}
        // Чип «Нещодавні» пише тип прийому, з яким відкрито аркуш (тап по
        // сегменту «Вечеря»), а не той, що вгадав би годинник у мить тапу.
        onQuickAddMeal={
          onQuickAddMeal
            ? (chip: QuickChip) => {
                onQuickAddMeal(chip, addMealInitialMealType ?? undefined);
                markComposeSaved(NUTRITION_MEAL_COMPOSE_KEY);
              }
            : undefined
        }
        onConsumePantryItem={pantry.consumePantryItem}
        savedRecipes={savedRecipes}
        favorites={favorites}
      />

      {/* Аркуш одного прийому hero-стрічки — див. `mealTypeSheetMeals`. */}
      <MealTypeSheet
        onAddMeal={onAddMeal}
        mealType={openMealTypeSheet}
        date={mealTypeSheetDate}
        meals={mealTypeSheetMeals}
        onClose={() => onCloseMealTypeSheet?.()}
        onEditMeal={(date, meal) => {
          // Рівно те саме, що робить рядок журналу (`NutritionLogPage`):
          // форма редагування — один аркуш на весь модуль, і відкривається
          // він парою «сід у `editingMeal` + підняти `AddMealSheet`».
          onCloseMealTypeSheet?.();
          setEditingMeal({ date, ...meal });
          log.setAddMealSheetOpen(true);
        }}
        onRemoveMeal={(date, meal) => {
          if (!meal?.id) return;
          // Останній рядок прийому — закриваємо аркуш разом із ним:
          // порожній аркуш без кнопки додавання є глухим кутом, а сегмент
          // hero, з якого його відкрили, стає порожнім у ту саму мить.
          if (mealTypeSheetMeals.length <= 1) onCloseMealTypeSheet?.();
          // Той самий undo, що й у журналі: свайп — незворотний жест, і
          // аркуш не є приводом позбавляти його страхувальної сітки.
          onRemoveMeal(date, meal);
        }}
      />

      <AiQuotaPaywall />
    </>
  );
}
