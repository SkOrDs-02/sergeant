/**
 * Status: Active
 *
 * «Знайти страву»: збережені рецепти з вибраним продуктом Комори (вибір
 * власника 2026-12-30, «а з фільтром б»). Продукт можна змінити або зняти,
 * «Лише з наявного» ховає страви, на які чогось бракує. Лише перегляд:
 * запасів не списує й у журнал не пише.
 */
import {
  displayFoodName,
  recipeAvailability,
  recipeUsesProduct,
  type PantryItem,
  type RecipeAvailability,
} from "@sergeant/nutrition-domain";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Sheet } from "@shared/components/ui/Sheet";
import { Switch } from "@shared/components/ui/Switch";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { useMemo, useState } from "react";
import type { SavedRecipe } from "../lib/recipeBook";
import { SelectRow } from "./SelectRow";

const t = nutritionPagesMessages.findRecipe;
const ALL = "";
const SHOWN = 3;
const ORDER = { ready: 0, check: 1, missing: 2 } as const;

function shortList(names: readonly string[]): string {
  const rest = names.length - SHOWN;
  const head = names.slice(0, SHOWN).join(", ");
  return rest > 0 ? `${head} ${t.andMore.replace("{n}", String(rest))}` : head;
}

function statusText({ status, missing, check }: RecipeAvailability): string {
  if (status === "ready") return t.ready;
  if (status === "check") return t.check.replace("{list}", shortList(check));
  const names = missing.map((m) =>
    `${m.name} ${m.quantity.replace(" ", "\u00a0")}`.trim(),
  );
  return t.missing.replace("{list}", shortList(names));
}

interface PantryRecipesSheetProps {
  /** Продукт, з картки якого відкрили аркуш. */
  product: string;
  recipes: readonly SavedRecipe[];
  pantryItems: readonly PantryItem[];
  onClose: () => void;
}

export function PantryRecipesSheet({
  product,
  recipes,
  pantryItems,
  onClose,
}: PantryRecipesSheetProps) {
  const [filter, setFilter] = useState(product);
  const [onlyReady, setOnlyReady] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      recipes
        .filter((r) => r.ingredients.length > 0)
        .map((recipe) => ({
          recipe,
          have: recipeAvailability(recipe.ingredients, pantryItems),
        }))
        .sort(
          (a, b) =>
            ORDER[a.have.status] - ORDER[b.have.status] ||
            a.have.missing.length - b.have.missing.length,
        ),
    [recipes, pantryItems],
  );
  // У виборі лише продукти, з яких є страва: порожніх переходів немає.
  const products = useMemo(() => {
    const names = pantryItems
      .filter((p) => p.qty == null || p.qty > 0)
      .map((p) => displayFoodName(p.name));
    return [...new Set([product, ...names])].filter((name) =>
      rows.some((r) => recipeUsesProduct(r.recipe.ingredients, name)),
    );
  }, [product, pantryItems, rows]);

  const shown = rows.filter(
    (r) =>
      (filter === ALL || recipeUsesProduct(r.recipe.ingredients, filter)) &&
      (!onlyReady || r.have.status !== "missing"),
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={t.title}
      panelClassName="nutrition-sheet"
      zIndex={130}
    >
      <SelectRow
        id="find-recipe-product"
        label={t.product}
        value={filter}
        options={[
          { value: ALL, label: t.allProducts },
          ...products.map((name) => ({ value: name, label: name })),
        ]}
        onChange={setFilter}
      />
      <Switch
        className="flex min-h-[52px] items-center border-b border-line"
        label={t.onlyReady}
        checked={onlyReady}
        onChange={setOnlyReady}
      />
      {shown.length === 0 ? (
        <p role="status" className="py-4 text-style-body text-muted">
          {t.nothingReady}
        </p>
      ) : (
        shown.map(({ recipe, have }) => (
          <DisclosureRow
            key={recipe.id}
            title={recipe.title}
            caption={[
              recipe.timeMinutes ? `${recipe.timeMinutes} хв` : "",
              recipe.servings ? `${recipe.servings} порц.` : "",
              statusText(have),
            ]
              .filter(Boolean)
              .join(" · ")}
            open={openId === recipe.id}
            onToggle={() =>
              setOpenId((id) => (id === recipe.id ? null : recipe.id))
            }
          >
            <ul className="list-disc space-y-1 pl-5 text-style-body text-text">
              {recipe.ingredients.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {recipe.steps.length > 0 && (
              <ol className="list-decimal space-y-1 pl-5 text-style-body text-text">
                {recipe.steps.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ol>
            )}
          </DisclosureRow>
        ))
      )}
    </Sheet>
  );
}
