/**
 * FoodPickerSection — пошук продукту на кроці «source».
 *
 * AI-CONTEXT: секція лише шукає й віддає обраний продукт наверх. Картка
 * звʼязаного продукту (вага порції + живий перерахунок КБЖВ) переїхала
 * у `PickedFoodCard` на крок «fill»: `AddMealSheet` авто-переходить на
 * «fill» у тому ж рендері, у якому зʼявляється `pickedFood`, тож на
 * цьому кроці така картка недосяжна за побудовою.
 *
 * Last validated: 2026-08-22
 * Status: Active
 */
import { Fragment, useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Input, FIELD_LABEL } from "@shared/components/ui/Input";
import type { FoodSearchProduct } from "@shared/api";
import { FoodHitRow } from "./FoodHitRow";
import type { FoodPortion, FoodProduct } from "../../lib/foodDb/foodDb";
import { withHouseholdServing } from "../../lib/foodDb/householdPortions";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { SEARCH_QUERY_MAX_LEN, type ProductNutrients } from "@sergeant/shared";

/**
 * Підписи зовнішніх джерел пошуку (`FoodSearchProduct.source`, енум
 * `off | usda | silpo` у `packages/shared/src/schemas/nutrition.ts`).
 * Раніше всі зовнішні хіти підписувались «Open Food Facts» — silpo/usda
 * хіт не має маскуватись під OFF. Невідоме джерело падає в OFF-підпис
 * (історичний дефолт для зовнішніх хітів).
 */
const EXTERNAL_SOURCE_LABELS: Record<string, string> = {
  off: "Open Food Facts",
  usda: "USDA",
  silpo: "Сільпо",
};

const OWN_PRODUCT_LABEL = "Мій продукт";

/**
 * Вбудована базова їжа (огірок, гречка): локальні сіди (`origin: "seed"`) і
 * серверна `generic_foods`. Раніше перші підписувались «Мій продукт», а
 * другі «USDA»: сервер віддає їх із `source: "usda"`, бо енум контракту
 * базової їжі не знає (`genericFoods.ts`). Відрізняє їх стабільний id
 * `gen_<slug>`, тож контракт лишається як є.
 */
const BASE_FOOD_LABEL = "Базовий продукт";

function isBaseFoodId(id: unknown): boolean {
  return String(id ?? "").startsWith("gen_");
}

function externalSourceLabel(source: string | undefined, id?: unknown): string {
  if (isBaseFoodId(id)) return BASE_FOOD_LABEL;
  return (
    (source ? EXTERNAL_SOURCE_LABELS[source] : undefined) ?? "Open Food Facts"
  );
}

function localSourceLabel(p: FoodProduct): string {
  return p.origin === "seed" || isBaseFoodId(p.id)
    ? BASE_FOOD_LABEL
    : OWN_PRODUCT_LABEL;
}

export interface PickedFood {
  id?: string | number;
  name?: string;
  brand?: string;
  defaultGrams?: number;
  per100?: {
    kcal?: number | null;
    protein_g?: number | null;
    fat_g?: number | null;
    carbs_g?: number | null;
  };
  source?: string;
  /** Власні порції продукту; немає чи порожньо - лише грами. */
  portions?: FoodPortion[];
  /**
   * Продукт зібрано на кроці «З упаковки», але ще не записано в базу:
   * його пише `AddMealSheet` разом із записом (скасування нічого не лишає).
   */
  unsaved?: boolean;
  /** Штрихкод, під яким людина ділиться продуктом (spec nutrition-shared-products). */
  sharedBarcode?: string | undefined;
  /**
   * «Продукт» зібрано з порції самого запису (оцінка Сержанта з чату чи
   * фото): у базі його немає, `id` синтетичний. Дає поле ваги з
   * пропорційним перерахунком, але не є продуктом: не пишеться в
   * `foodId`, не стає `productDb`, не йде в обране.
   */
  fromPortion?: boolean;
  /**
   * Звідки продукт локальної бази (`FoodProduct.origin`): свій чи
   * вбудований. Зовнішні хіти поля не мають.
   */
  origin?: "user" | "seed" | undefined;
  /**
   * Нутрієнти понад КБЖВ із відповіді на скан (N9). Транзитні: живуть у
   * вʼюмоделі аркуша й НЕ їдуть у `FoodProduct` — розбір у
   * `ProductNutrientsRow.tsx`. Ключа немає, коли джерело таких даних не
   * віддає взагалі; `null` усередині — «спитали, немає».
   */
  nutrients?: ProductNutrients;
  /**
   * Фото продукту з OFF (U1). Транзитне, як і `nutrients`: у
   * `FoodProduct` не їде. Немає — картка малює іконку категорії.
   */
  imageUrl?: string | null;
}

/**
 * Старт картки «скільки зʼїв» для продукту з пошуку чи блоку «Улюблені»:
 * побутова порція корпусу (OD-27 Х-1 а) і вага на старті. Один шлях на
 * обидва входи, тож картка поводиться однаково.
 */
export function startPickedFood(p: PickedFood): {
  food: PickedFood;
  grams: string;
} {
  const food = withHouseholdServing(p);
  return { food, grams: String(Math.round(Number(food.defaultGrams) || 100)) };
}

interface FoodPickerSectionProps {
  foodQuery: string;
  setFoodQuery: Dispatch<SetStateAction<string>>;
  foodHits: FoodProduct[];
  offHits: FoodSearchProduct[];
  foodBusy: boolean;
  offBusy: boolean;
  foodErr: string;
  /** Обидва пошуки догнали набраний запит і завершились (див. `useFoodSearch`). */
  searchSettled?: boolean;
  setPickedFood: Dispatch<SetStateAction<PickedFood | null>>;
  setPickedGrams: Dispatch<SetStateAction<string>>;
}

export function FoodPickerSection({
  foodQuery,
  setFoodQuery,
  foodHits,
  offHits,
  foodBusy,
  offBusy,
  foodErr,
  searchSettled = false,
  setPickedFood,
  setPickedGrams,
}: FoodPickerSectionProps) {
  // Зовнішні хіти згруповані за джерелом (сервер віддає їх упереміш):
  // кожна група несе власний заголовок-роздільник і підпис для іконки рядка.
  const offHitGroups = useMemo(() => {
    const groups: { label: string; hits: FoodSearchProduct[] }[] = [];
    for (const p of offHits) {
      const label = externalSourceLabel(p.source, p.id);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.hits.push(p);
      else groups.push({ label, hits: [p] });
    }
    return groups;
  }, [offHits]);

  const noResults =
    searchSettled &&
    !foodErr &&
    foodQuery.trim().length >= 2 &&
    foodHits.length === 0 &&
    offHits.length === 0;

  return (
    <div className="mb-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className={FIELD_LABEL}>Продукт</div>
        {(foodBusy || offBusy) && (
          <span className="text-style-caption text-subtle flex items-center gap-1.5">
            пошук…
          </span>
        )}
      </div>

      <Input
        value={foodQuery}
        onChange={(e) => setFoodQuery(e.target.value)}
        placeholder="Продукт"
        // Межа сервера, не загальна межа назви: `FoodSearchQuerySchema`
        // приймає рівно стільки, і довший запит повертався 400-ю, яку екран
        // показував як «нічого не знайдено».
        maxLength={SEARCH_QUERY_MAX_LEN}
        showCharCount={false}
        aria-label="Пошук продукту"
        // Не `type="search"` (поле має власний UX без нативного
        // хрестика), тож guard з `Input` не спрацьовує — спред потрібен
        // явно. Причина — у `searchFieldProps.ts`.
        {...searchFieldProps("food-search")}
      />
      {foodErr && (
        <div className="text-style-caption text-muted">{foodErr}</div>
      )}
      {(foodHits.length > 0 || offHits.length > 0) && (
        <div className="max-h-56 overflow-y-auto border-y border-line">
          <ul className="divide-y divide-line">
            {foodHits.map((p) => (
              <FoodHitRow
                key={p.id}
                p={p}
                externalSourceLabel={localSourceLabel(p)}
                onPick={() => {
                  // Базовий продукт стартує з побутової порції (OD-27 Х-1 а).
                  const start = startPickedFood(p);
                  setPickedFood(start.food);
                  setPickedGrams(start.grams);
                  setFoodQuery("");
                }}
              />
            ))}
            {offHitGroups.map((group, groupIndex) => (
              <Fragment key={`${group.label}-${groupIndex}`}>
                {/* Роздільник потрібен, коли є з чим розділяти: локальні
                    хіти вище або більше ніж одне зовнішнє джерело. */}
                {(foodHits.length > 0 || offHitGroups.length > 1) && (
                  <li className="pt-3 pb-1 text-style-label text-muted">
                    {group.label}
                  </li>
                )}
                {group.hits.map((p) => (
                  <FoodHitRow
                    key={p.id}
                    p={p}
                    externalSourceLabel={group.label}
                    onPick={() => {
                      const start = startPickedFood(p as PickedFood);
                      setPickedFood(start.food);
                      setPickedGrams(start.grams);
                      setFoodQuery("");
                    }}
                  />
                ))}
              </Fragment>
            ))}
          </ul>
        </div>
      )}
      {noResults && (
        <p className="text-style-body text-muted">
          Не знайшов «{foodQuery.trim()}». Спробуй іншу форму слова, скануй
          штрихкод або додай свій продукт.
        </p>
      )}
      {offHitGroups.some((g) => g.label === EXTERNAL_SOURCE_LABELS["off"]) && (
        <p className="text-style-caption text-subtle">
          Дані про продукти:{" "}
          <a
            href="https://world.openfoodfacts.org"
            target="_blank"
            rel="noopener noreferrer"
            className="underline focus-ring"
          >
            Open Food Facts
          </a>{" "}
          (ліцензія ODbL)
        </p>
      )}
    </div>
  );
}
