/**
 * Last validated: 2026-10-08
 * Status: Active
 */
import { useState, type ComponentProps } from "react";
import { AddSheetRepeat } from "../AddSheetRepeat";
import type { Meal } from "@sergeant/nutrition-domain";
import type { PickedFood } from "./FoodPickerSection";
import { BarcodeSection } from "./BarcodeSection";
import { partialBarcodeName } from "./partialBarcodeName";
import { ManualEntryTab } from "./ManualEntryTab";
import { PhotoStep } from "./PhotoStep";
import { SearchTabPanel } from "./SearchTabPanel";
import { SourceTabs, type SourceTabId } from "./SourceTabs";

interface SourceStepProps {
  packageRequest?: number;
  /** Штрихкод без збігу, яким можна поділитися (spec Р2). */
  packageBarcode?: string | null;
  initialSourceChosen?: boolean;
  singleMealOnly?: boolean;
  recordDate?: string | undefined;
  yesterdayMeals: readonly Meal[];
  onCopyYesterday?: (() => void) | undefined;
  sourceTab: SourceTabId;
  onTabChange: (tab: SourceTabId) => void;
  search: ComponentProps<typeof SearchTabPanel>;
  barcode: ComponentProps<typeof BarcodeSection>;
  onPhotoApply: ComponentProps<typeof PhotoStep>["onApply"];
  onPackageCreated: (product: PickedFood, grams: string) => void;
  onWholeMeal: () => void;
}

/**
 * Крок «Звідки страва?» аркуша `AddMealSheet`: вкладки джерел і їхні панелі.
 * Винесено з `AddMealSheet` під стелю Hard Rule #18 (поведінка не змінена).
 */
export function SourceStep({
  packageRequest = 0,
  packageBarcode = null,
  initialSourceChosen = false,
  singleMealOnly = false,
  recordDate,
  yesterdayMeals,
  onCopyYesterday,
  sourceTab,
  onTabChange,
  search,
  barcode,
  onPhotoApply,
  onPackageCreated,
  onWholeMeal,
}: SourceStepProps) {
  // Скан дав назву без КБЖВ: «Ввести вручну» веде в «На 100 г» з назвою.
  const [packageName, setPackageName] = useState("");
  const [localPackageRequest, setLocalPackageRequest] = useState(0);
  const [chooserOpen, setChooserOpen] = useState(!initialSourceChosen);
  const [lastTab, setLastTab] = useState(sourceTab);
  const [visited, setVisited] = useState<SourceTabId[]>(
    initialSourceChosen ? [sourceTab] : [],
  );
  // Переходи зі сканера (фото/ручний ввід) теж означають явний вибір.
  if (lastTab !== sourceTab) {
    setLastTab(sourceTab);
    setChooserOpen(false);
    if (!visited.includes(sourceTab)) setVisited([...visited, sourceTab]);
  }
  function choose(tab: SourceTabId) {
    search.sourcePick.cancelAutoPick();
    setChooserOpen(false);
    if (!visited.includes(tab)) setVisited([...visited, tab]);
    onTabChange(tab);
  }
  return (
    <>
      {chooserOpen && !singleMealOnly && (
        <AddSheetRepeat
          recordDate={recordDate}
          yesterdayMeals={onCopyYesterday ? yesterdayMeals : []}
          onCopyYesterday={() => onCopyYesterday?.()}
          chips={search.onQuickAddMeal ? search.quickChips : []}
          onQuickAdd={(chip) => search.onQuickAddMeal?.(chip)}
          onDone={search.onQuickAdded}
        />
      )}
      <SourceTabs
        active={sourceTab}
        expanded={chooserOpen}
        onExpand={() => {
          search.sourcePick.cancelAutoPick();
          setChooserOpen(true);
        }}
        onChange={choose}
        sources={singleMealOnly ? ["search", "scan", "manual"] : undefined}
      />

      {visited.includes("search") && (
        <div hidden={chooserOpen || sourceTab !== "search"}>
          <SearchTabPanel
            {...search}
            quickChips={chooserOpen ? [] : search.quickChips}
          />
        </div>
      )}

      {visited.includes("scan") && (
        <div hidden={chooserOpen || sourceTab !== "scan"}>
          <BarcodeSection
            {...barcode}
            onManualEntryForBarcode={() => {
              const name = partialBarcodeName(barcode.barcodeNotice ?? null);
              if (name !== null) {
                setPackageName(name);
                setLocalPackageRequest((n) => n + 1);
              }
              barcode.onManualEntryForBarcode?.();
            }}
            onUsePhotoForBarcode={
              singleMealOnly ? undefined : barcode.onUsePhotoForBarcode
            }
          />
        </div>
      )}

      {visited.includes("photo") && (
        <div hidden={chooserOpen || sourceTab !== "photo"}>
          <PhotoStep onApply={onPhotoApply} />
        </div>
      )}

      {visited.includes("manual") && (
        <div hidden={chooserOpen || sourceTab !== "manual"}>
          <ManualEntryTab
            packageRequest={packageRequest + localPackageRequest}
            packageInitialName={packageName}
            packageBarcode={packageBarcode}
            onCreated={(product, grams) => {
              setPackageName("");
              onPackageCreated(product, grams);
            }}
            onWholeMeal={onWholeMeal}
          />
        </div>
      )}
    </>
  );
}
