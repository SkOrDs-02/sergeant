/** Status: Active */
import { useState } from "react";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import { Notice } from "@shared/components/ui/Notice";
import { messages } from "@shared/i18n/uk";
import type { PantryItem } from "@sergeant/nutrition-domain";
import type { useShoppingList } from "../hooks/useShoppingList";
import { useShoppingListPantryMath } from "../hooks/useShoppingListPantryMath";
import { mergeGeneratedShoppingList } from "../lib/shoppingListStorage";

export function ShoppingPreview({
  shopping,
  pantryItems,
}: {
  shopping: ReturnType<typeof useShoppingList>;
  pantryItems: PantryItem[];
}) {
  const copy = messages.nutrition.shoppingPreview;
  const [saveRejected, setSaveRejected] = useState(false);
  const next = mergeGeneratedShoppingList(
    shopping.shoppingList,
    shopping.preview,
  );
  const { calculated, enabled } = useShoppingListPantryMath(next, pantryItems);
  const close = () => shopping.setPreview(null);
  return (
    <Sheet
      open
      onClose={close}
      title={copy.title}
      description={enabled ? copy.note : copy.raw}
      panelClassName="nutrition-sheet"
      footer={
        <div className="flex flex-wrap gap-2 p-4">
          <Button variant="outline" onClick={close}>
            {copy.cancel}
          </Button>
          <Button
            variant="solid"
            disabled={shopping.syncing}
            onClick={() => {
              if (shopping.setGeneratedList(shopping.preview)) close();
              else setSaveRejected(true);
            }}
          >
            {copy.save}
          </Button>
        </div>
      }
    >
      {saveRejected && shopping.storageErr && (
        <Notice role="alert" tone="danger" className="mb-4">
          {shopping.storageErr}
        </Notice>
      )}
      {calculated.categories.map((cat) => (
        <section key={cat.name} className="mb-4">
          <h3 className="text-style-body font-bold">{cat.name}</h3>
          {cat.items.map((it) => (
            <div
              key={it.id}
              className="border-b border-line py-2 text-style-body break-words"
            >
              {it.name}
              {it.quantity && (
                <>
                  {" "}
                  · {copy.buy} {it.quantity}
                </>
              )}
              {it.calcNote && (
                <p className="text-style-label text-muted">{it.calcNote}</p>
              )}
            </div>
          ))}
        </section>
      ))}
      {calculated.athome.length > 0 && (
        <section>
          <h3 className="text-style-body font-bold">{copy.covered}</h3>
          {calculated.athome.map((it) => (
            <p key={it.id}>
              {it.name} · {it.calcNote}
            </p>
          ))}
        </section>
      )}
    </Sheet>
  );
}
