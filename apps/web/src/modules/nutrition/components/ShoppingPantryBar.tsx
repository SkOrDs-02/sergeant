/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дія «Покласти куплене в комору» у картці списку покупок і питання
 * «шт чи г?» для позицій з неясною одиницею. Позначити «куплено» нічого не
 * переносить саме по собі, тож після позначки зʼявляється ця помітна кнопка
 * зі лічильником, а не прихований «До комори» в ряду дрібних кнопок.
 */
import { Button } from "@shared/components/ui/Button";
import { Notice } from "@shared/components/ui/Notice";
import { messages } from "@shared/i18n/uk";
import type { PantryItem } from "../lib/pantryTextParser";
import type { AmbiguousPantryUnit } from "../lib/pantryAmbiguousUnitMemory";
import { PantryAmbiguousQtyPrompt } from "./PantryAmbiguousQtyPrompt";

const t = messages.nutrition.shoppingPantryBar;

export interface ShoppingPantryBarProps {
  /** Скільки позначених можна покласти зараз. */
  readyCount: number;
  onAddToPantry: () => void;
  ambiguousItems: readonly PantryItem[];
  onResolveAmbiguous: (idx: number, unit: AmbiguousPantryUnit) => void;
  onDismissAmbiguous: (idx: number) => void;
  /** Новий пристрій чекає першого pull. */
  syncing?: boolean;
  /** Останній запис не зберігся. */
  storageErr?: string;
}

export function ShoppingPantryBar({
  readyCount,
  onAddToPantry,
  ambiguousItems,
  onResolveAmbiguous,
  onDismissAmbiguous,
  syncing,
  storageErr,
}: ShoppingPantryBarProps) {
  return (
    <>
      {syncing && (
        <Notice role="status" tone="ink">
          {t.syncing}
        </Notice>
      )}
      {storageErr && <Notice tone="danger">{storageErr}</Notice>}
      {readyCount > 0 && (
        <Button
          type="button"
          variant="solid"
          onClick={onAddToPantry}
          className="w-full pointer-coarse:min-h-[44px]"
        >
          {t.addCta.replace("{count}", String(readyCount))}
        </Button>
      )}
      {ambiguousItems.length > 0 && (
        <div>
          <div className="text-style-caption text-muted">{t.ambiguousHint}</div>
          <PantryAmbiguousQtyPrompt
            items={ambiguousItems}
            onResolve={onResolveAmbiguous}
            onDismiss={onDismissAmbiguous}
            busy={false}
          />
        </div>
      )}
    </>
  );
}
