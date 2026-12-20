/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import type { ComponentProps } from "react";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { WorkoutCatalogSection } from "../workouts/WorkoutCatalogSection";
import { messages } from "@shared/i18n/uk";

const copy = messages.fizruk.sessionReorder;

type CatalogProps = ComponentProps<typeof WorkoutCatalogSection>;

export interface ReplaceCatalogSheetProps {
  itemId: string | null;
  open: boolean;
  onClose: () => void;
  /** Одиночний вибір: тап по вправі каталогу замінює її й закриває аркуш. */
  onPick: CatalogProps["handleExerciseInListClick"];
  catalog: Omit<CatalogProps, "mode" | "handleExerciseInListClick">;
}

/**
 * Каталог у режимі заміни вправи: той самий `WorkoutCatalogSection`, що й
 * для додавання, але в окремому аркуші з одиночним вибором. Відкривається
 * ПІСЛЯ закриття аркуша заміни, тож у стеку діалогів він один.
 */
export function ReplaceCatalogSheet({
  itemId,
  open,
  onClose,
  onPick,
  catalog,
}: ReplaceCatalogSheetProps) {
  return (
    <Sheet
      open={open}
      returnFocusFallback={() =>
        itemId
          ? document.getElementById(`session-exercise-menu-${itemId}`)
          : null
      }
      onClose={onClose}
      title={copy.replaceSheetTitle}
      footer={
        <Button
          variant="outline"
          tone="neutral"
          className="h-11 w-full"
          onClick={onClose}
        >
          {copy.cancel}
        </Button>
      }
    >
      <WorkoutCatalogSection
        {...catalog}
        mode="replace"
        handleExerciseInListClick={onPick}
      />
    </Sheet>
  );
}
