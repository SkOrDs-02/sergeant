/**
 * Last validated: 2026-09-26
 * Status: Active
 */
import type { Dispatch, SetStateAction } from "react";
import { SectionErrorBoundary } from "@shared/components/ui/SectionErrorBoundary";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import type { useToast } from "@shared/hooks/useToast";
import { PantryCard } from "../components/PantryCard";
import { ShoppingPreview } from "../components/ShoppingPreview";
import { ShoppingListCard } from "../components/ShoppingListCard";
import { SubTabs } from "../components/SubTabs";
import { BarcodeLookupNotice } from "../components/BarcodeLookupNotice";
import { NutritionPantrySelector } from "../components/NutritionPantrySelector";
import type {
  NutritionRecipe,
  NutritionWeekPlan,
} from "../hooks/useNutritionUiState";
import type { useNutritionPantries } from "../hooks/useNutritionPantries";
import type { useShoppingList } from "../hooks/useShoppingList";
import { pickShoppingEntries } from "../lib/shoppingListRestore";
import { useSavedRecipes } from "../hooks/useSavedRecipes";
import type { PantryBarcodeNotice } from "../hooks/usePantryBarcodeScan";
import type { PantrySubTab } from "../lib/nutritionRouter";
import type { ShoppingToPantry } from "../hooks/useShoppingToPantry";

type PantryController = ReturnType<typeof useNutritionPantries>;
type ShoppingController = ReturnType<typeof useShoppingList>;
type Toast = ReturnType<typeof useToast>;

interface NutritionPantryPageProps {
  pantry: PantryController;
  shopping: ShoppingController;
  recipes: NutritionRecipe[];
  weekPlan: NutritionWeekPlan | null;
  shoppingBusy: boolean;
  busy: boolean;
  pantrySubTab: PantrySubTab;
  setPantrySubTab: (id: PantrySubTab) => void;
  pantryScanStatus: string;
  setPantryScanStatus: Dispatch<SetStateAction<string>>;
  setPantryScannerOpen: Dispatch<SetStateAction<boolean>>;
  pantryBarcodeNotice?: PantryBarcodeNotice | null | undefined;
  onRetryPantryBarcode?: (() => void) | undefined;
  onDismissPantryBarcodeNotice?: (() => void) | undefined;
  toast: Toast;
  generateShoppingList: (
    source: string,
    recipes?: unknown[],
  ) => void | Promise<void>;
  shoppingToPantry: ShoppingToPantry;
}

export function NutritionPantryPage({
  pantry,
  shopping,
  recipes,
  weekPlan,
  shoppingBusy,
  busy,
  pantrySubTab,
  setPantrySubTab,
  pantryScanStatus,
  setPantryScanStatus,
  setPantryScannerOpen,
  pantryBarcodeNotice,
  onRetryPantryBarcode,
  onDismissPantryBarcodeNotice,
  toast,
  generateShoppingList,
  shoppingToPantry,
}: NutritionPantryPageProps) {
  // «Мої рецепти» читаємо лише на вкладці «Покупки»: це джерело списку
  // покупок поруч зі згенерованими `recipes`.
  const {
    saved: savedRecipes,
    busy: savedRecipesBusy,
    error: savedRecipesError,
  } = useSavedRecipes(pantrySubTab === "shopping");
  return (
    <SectionErrorBoundary
      key="page-pantry"
      title="Не вдалось показати «Комора»"
    >
      <>
        <h1 className="text-style-headline text-text">Комора</h1>
        <SubTabs
          ariaLabel="Розділи комори"
          value={pantrySubTab}
          onChange={(id) => setPantrySubTab(id as PantrySubTab)}
          tabs={[
            { id: "items", label: "Комора" },
            { id: "shopping", label: "Покупки" },
          ]}
        />
        {pantrySubTab === "items" ? (
          <>
            {/* Порожня комора лишає вибір місця окремою карткою над формою;
                наповнена переносить його в шапку списку. «Порожня» - за
                збереженими позиціями, а не за живим парсом чернетки
                (`effectiveItems`): інакше картка зникала б з першою літерою. */}
            {pantry.pantryItems.length === 0 && (
              <NutritionPantrySelector pantry={pantry} busy={busy} />
            )}
            <PantryCard
              busy={busy}
              parsePantry={pantry.parsePantry}
              newItemName={pantry.newItemName}
              setNewItemName={pantry.setNewItemName}
              upsertItem={pantry.upsertItem}
              pantryItems={pantry.pantryItems}
              pantryText={pantry.pantryText}
              setPantryText={pantry.setPantryText}
              effectiveItems={pantry.effectiveItems}
              editItemAt={pantry.editItemAt}
              removeItemAtOrByName={(idx, name) => {
                if (pantry.pantryItems.length > 0) {
                  const removed = pantry.pantryItems[idx];
                  pantry.removeItemAt(idx);
                  if (removed) {
                    showUndoToast(toast, {
                      msg: `Прибрано «${removed.name}» з комори`,
                      onUndo: () => pantry.upsertItem(removed),
                    });
                  }
                } else if (name) {
                  pantry.removeItem(name);
                }
              }}
              pantryItemsLength={pantry.pantryItems.length}
              pantrySummary={pantry.pantrySummary}
              parsePreview={pantry.parsePreview}
              confirmParsePreview={pantry.confirmParsePreview}
              dismissParsePreview={pantry.dismissParsePreview}
              ambiguousPantryItems={pantry.ambiguousPantryItems}
              resolveAmbiguousPantryItem={pantry.resolveAmbiguousPantryItem}
              dismissAmbiguousPantryItem={pantry.dismissAmbiguousPantryItem}
              rememberAmbiguousChoice={pantry.rememberAmbiguousChoice}
              onScanBarcode={() => {
                setPantryScanStatus("");
                setPantryScannerOpen(true);
              }}
              placeFilter={pantry.placeFilter}
              placeSelector={
                <NutritionPantrySelector pantry={pantry} busy={busy} compact />
              }
            />
            {pantryScanStatus && !pantryBarcodeNotice && (
              <div className="text-style-caption text-subtle px-1">
                {pantryScanStatus}
              </div>
            )}
            {pantryBarcodeNotice && onDismissPantryBarcodeNotice && (
              <BarcodeLookupNotice
                kind={pantryBarcodeNotice.kind}
                onDismiss={onDismissPantryBarcodeNotice}
                onRetry={onRetryPantryBarcode}
              />
            )}
          </>
        ) : (
          <>
            {shopping.preview && (
              <ShoppingPreview
                shopping={shopping}
                pantryItems={pantry.effectiveItems}
              />
            )}
            <ShoppingListCard
              recipes={recipes}
              savedRecipes={savedRecipes}
              savedRecipesBusy={savedRecipesBusy}
              savedRecipesError={savedRecipesError}
              weekPlan={weekPlan}
              pantryItems={pantry.effectiveItems}
              shoppingList={shopping.shoppingList}
              shoppingBusy={shoppingBusy}
              onGenerate={generateShoppingList}
              onToggleItem={shopping.toggle}
              onClearChecked={() => {
                // Один тап без підтвердження: прибрані позиції лишаються для
                // «Повернути» (повертаються лише вони, решта списку ціла).
                const removed = pickShoppingEntries(
                  shopping.shoppingList,
                  (i) => i.checked,
                );
                shopping.clearChecked();
                showUndoToast(toast, {
                  msg: `Прибрано позначені: ${removed.length}`,
                  onUndo: () => shopping.restoreItems(removed),
                });
              }}
              onClearAll={() => {
                const removed = pickShoppingEntries(shopping.shoppingList);
                shopping.clearAll();
                showUndoToast(toast, {
                  msg: `Список очищено: ${removed.length}`,
                  onUndo: () => shopping.restoreItems(removed),
                });
              }}
              onAddItem={shopping.addItem}
              awaitingUnitIds={shoppingToPantry.ambiguousShopIds}
              pantryBar={{
                readyCount: shoppingToPantry.readyCount,
                onAddToPantry: shoppingToPantry.addCheckedToPantry,
                ambiguousItems: shoppingToPantry.ambiguousItems,
                onResolveAmbiguous: shoppingToPantry.resolveAmbiguous,
                onDismissAmbiguous: shoppingToPantry.dismissAmbiguous,
                syncing: shopping.syncing,
                storageErr: shopping.storageErr,
              }}
            />
          </>
        )}
      </>
    </SectionErrorBoundary>
  );
}
