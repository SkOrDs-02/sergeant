/**
 * PickedFoodCard — картка звʼязаного продукту на кроці «fill»: КБЖВ з
 * етикетки на 100 г, вага зʼїденої порції і живий перерахунок макросів
 * під цю вагу.
 *
 * AI-CONTEXT: картка навмисно живе на кроці «fill», а не на «source».
 * Раніше вона рендерилась усередині `FoodPickerSection`, тобто лише на
 * кроці «source» — а `AddMealSheet` перемикає крок на «fill» у тому ж
 * рендері, у якому зʼявляється `pickedFood` (авто-перехід). Через це
 * поле ваги розмонтовувалось рівно тоді, коли мало б зʼявитись: продукт
 * із пошуку завжди зберігався з типовою порцією, і змінити її було
 * неможливо. Юніт-тести цього не бачили, бо передавали `pickedFood`
 * пропом напряму. Не повертай цей блок на крок «source».
 *
 * Status: Active
 * Last validated: 2026-08-22
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { stepButtonClass } from "./choiceClasses";
import type { Dispatch, SetStateAction } from "react";
import { Input } from "@shared/components/ui/Input";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { Icon } from "@shared/components/ui/Icon";
import { Measure } from "@shared/components/ui/Measure";
import { WheelPicker } from "@shared/components/ui/WheelPicker";
import { useCoarsePointer } from "@shared/hooks/useCoarsePointer";
import { useDecimalDraft } from "@shared/hooks/useDecimalDraft";
import { ProductNutrientsRow } from "./ProductNutrientsRow";
import { ProductThumb } from "./ProductThumb";
import { macrosForGramsNullable } from "../../lib/foodDb/foodDb";
import {
  MAX_PORTION_GRAMS,
  macrosToFormFields,
  type MealFormState,
} from "./mealFormUtils";
import { useWheelGrams } from "./useWheelGrams";
import { PortionQuantityField, PortionUnitPicker } from "./PortionUnitControls";
import { pickInitialUnit, readLastUnit } from "./portionUnits";
import type { PickedFood } from "./FoodPickerSection";
import { messages } from "@shared/i18n/uk";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { addDaysISODate, todayISODate } from "@sergeant/nutrition-domain";
import type { LastFoodPortion } from "../../lib/lastFoodPortion";
import type { NutritionFavorites } from "../../hooks/useNutritionFavorites";
import { FavoriteToggle } from "./FavoriteToggle";
import { ReportSharedProductButton } from "./ReportSharedProductButton";
import { barcodeOfScannedFood } from "../../lib/sharedProducts";

const QUICK_GRAMS = ["50", "100", "150", "200"] as const;

/** Ідентичність «цей продукт під цією вагою» для гарда перерахунку. */
function rescaleKey(food: PickedFood, grams: string): string {
  return `${String(food.id ?? food.name ?? "")}|${grams}`;
}

interface PickedFoodCardProps {
  // Картка у форму лише ПИШЕ (перерахунок під вагу). Читала її рівно
  // прибрана звідси плашкова стрічка КБЖВ — див. коментар у розмітці.
  setForm: Dispatch<SetStateAction<MealFormState>>;
  pickedFood: PickedFood;
  pickedGrams: string;
  setPickedGrams: Dispatch<SetStateAction<string>>;
  /** Повернутись на крок «source», щоб обрати інший продукт. */
  onChangeProduct: () => void;
  /**
   * Не перераховувати макроси на першому рендері.
   *
   * Потрібно рівно при РЕДАГУВАННІ прийому: продукт відновлюється з
   * `foodId`, і без цього прапорця ефект нижче миттю затер би збережені
   * макроси добутком `per100 × вага`. Для страви, чиї КБЖВ людина
   * правила руками (або які приїхали з фото), це була б тиха підміна
   * даних при самому лише відкритті аркуша.
   *
   * Далі картка працює як завжди: щойно людина міняє вагу чи продукт,
   * перерахунок вмикається.
   */
  skipInitialRescale?: boolean | undefined;
  /** Повідомляє обрану одиницю продукту з порціями (памʼять «остання одиниця»). */
  onUnitChange?: ((foodId: string, unitId: string) => void) | undefined;
  /**
   * Вага минулого запису цього продукту (OD-27 Х-1 б). Читається раз на
   * монтуванні; відсутня (редагування, комора) — старт як раніше.
   */
  getLastPortion?: ((foodId: string) => LastFoodPortion | null) | undefined;
  /** Позначка «улюблене» (OD-27 Х-3 б); немає — серця немає. */
  favorites?: NutritionFavorites | undefined;
}

/**
 * «сьогодні» / «вчора» / «15 листопада» з день-ключа пристрою (ADR-0078).
 * Не `formatDayKeyUk`: той дає короткий місяць («15 лис»), а погоджений
 * мокап — повний.
 */
function lastPortionDate(date: string): string {
  const today = todayISODate();
  if (date === today) return messages.nutrition.repeat.today;
  if (date === addDaysISODate(today, -1))
    return messages.nutrition.repeat.yesterdayDay;
  const [y, m, d] = date.split("-").map(Number);
  return formatDayMonth(new Date(y ?? 0, (m ?? 1) - 1, d ?? 1));
}

export function PickedFoodCard({
  setForm,
  pickedFood,
  pickedGrams,
  setPickedGrams,
  onChangeProduct,
  skipInitialRescale = false,
  onUnitChange,
  getLastPortion,
  favorites,
}: PickedFoodCardProps) {
  const portions = pickedFood.portions ?? [];
  const foodId = pickedFood.id != null ? String(pickedFood.id) : "";
  // Вага минулого запису виграє типову (і побутову порцію корпусу), але
  // лише коли на старті стоїть саме типова вага продукту: фасування з чека
  // чи відновлена чернетка точніші.
  const [lastPortion] = useState(() => {
    if (skipInitialRescale || !foodId || !getLastPortion) return null;
    const typical = Math.round(Number(pickedFood.defaultGrams) || 100);
    return Number(pickedGrams) === typical ? getLastPortion(foodId) : null;
  });
  const [unitId, setUnitId] = useState(() =>
    pickInitialUnit(
      portions,
      foodId ? readLastUnit(foodId) : null,
      skipInitialRescale,
      lastPortion != null,
    ),
  );
  const portion = portions.find((p) => p.id === unitId) ?? null;
  // Одиниця за замовчуванням - порція з кількістю 1: вага мусить їй
  // відповідати, інакше поле показувало б «0,33 скибки». Один раз на старті.
  const [startPortion] = useState(portion);
  useEffect(() => {
    const start = lastPortion?.grams ?? startPortion?.grams;
    if (start != null) setPickedGrams(String(start));
  }, [lastPortion, startPortion, setPickedGrams]);
  useEffect(() => {
    if (foodId && portions.length > 0) onUnitChange?.(foodId, unitId);
  }, [foodId, portions.length, unitId, onUnitChange]);

  // R2-UI-18 · On touch devices the numeric grams field pops the OS numpad
  // over half the sheet; a scroll-snap wheel keeps the value inline. Desktop
  // keeps the precise +/− stepper + numeric field (arbitrary grams).
  const coarsePointer = useCoarsePointer();
  // Кома в грамах: «150,5» під `type="number"` доїжджало сюди порожнім
  // рядком, і поле стрибало на 0 прямо під час набору. Стан лишається
  // канонічним рядком із крапкою — усі `Number(pickedGrams)` нижче цілі.
  const gramsDraft = useDecimalDraft(pickedGrams, MAX_PORTION_GRAMS, (value) =>
    setPickedGrams(value == null ? "" : String(value)),
  );
  // Сталий список значень колеса + число, на якому воно стоїть. Обидва —
  // у `useWheelGrams`; там же розбір, чому виведення списку з самого
  // значення змушувало колесо стрибати після кожного коміту.
  const wheel = useWheelGrams(pickedGrams);

  const applyPickedFood = useCallback(
    (p: PickedFood, gramsRaw: string | number) => {
      const g = Number(
        String(gramsRaw || "")
          .trim()
          .replace(",", "."),
      );
      const grams = Number.isFinite(g) && g > 0 ? g : p.defaultGrams || 100;
      const mac = macrosForGramsNullable(p.per100, grams);
      setForm((s) => ({
        ...s,
        // Назва продукту сіється ЛИШЕ в порожнє поле. Ефект перезапускає
        // цей апдейтер на кожну зміну ваги, тож зворотний порядок
        // (`продукт || s.name`) затирав уже перейменовану людиною страву
        // щоразу, коли вона крутила порцію.
        name: s.name || [p.name, p.brand].filter(Boolean).join(" ").trim(),
        ...macrosToFormFields(mac),
        err: "",
      }));
    },
    [setForm],
  );

  // Пара «продукт + вага», під яку макроси вже пораховані. При
  // редагуванні сідаємо нею одразу на монтуванні, тож перший прогін ефекту
  // нічого не пише — див. `skipInitialRescale`.
  const appliedKeyRef = useRef<string | null>(
    skipInitialRescale ? rescaleKey(pickedFood, pickedGrams) : null,
  );

  // Live-перерахунок при зміні кількості грамів.
  useEffect(() => {
    // Перераховуємо ЛИШЕ під додатну вагу. Порожнє поле — це «людина
    // стирає, щоб набрати інше», а «0» набирається так само легко; в
    // обох випадках `applyPickedFood` відкотився б на `defaultGrams`, і
    // плашки внизу показували б КБЖВ на 100 г, поки в полі стоїть 0.
    // Останні пораховані значення чесніші за таку підстановку.
    const grams = Number(String(pickedGrams).trim().replace(",", "."));
    if (!Number.isFinite(grams) || grams <= 0) return;
    const key = rescaleKey(pickedFood, pickedGrams);
    if (appliedKeyRef.current === key) return;
    appliedKeyRef.current = key;
    applyPickedFood(pickedFood, pickedGrams);
  }, [pickedGrams, pickedFood, applyPickedFood]);

  return (
    <div className="mb-4 border-y border-line">
      {/* Назва + зміна продукту */}
      <div className="flex items-center justify-between gap-2 pt-3 pb-2">
        <ProductThumb
          name={pickedFood.name ?? ""}
          imageUrl={pickedFood.imageUrl}
        />
        <div className="min-w-0 flex-1">
          <div className="text-style-body font-semibold text-text truncate">
            {[pickedFood.name, pickedFood.brand].filter(Boolean).join(" · ")}
            {pickedFood.source === "off" && (
              <span className="ml-1 text-style-caption font-normal text-subtle">
                · Open Food Facts
              </span>
            )}
            {pickedFood.source === "zakaz" && (
              <span className="ml-1 text-style-caption font-normal text-subtle">
                · zakaz.ua
              </span>
            )}
            {pickedFood.source === "user" && (
              <span className="ml-1 text-style-caption font-normal text-subtle">
                · Спільна база
              </span>
            )}
          </div>
          <div className="text-style-caption text-muted mt-0.5 tabular-nums">
            <Measure
              value={Math.round(pickedFood.per100?.kcal || 0)}
              unit="ккал"
            />{" "}
            · Б{" "}
            <Measure
              value={Math.round(pickedFood.per100?.protein_g || 0)}
              unit="г"
            />{" "}
            · Ж{" "}
            <Measure
              value={Math.round(pickedFood.per100?.fat_g || 0)}
              unit="г"
            />{" "}
            · В{" "}
            <Measure
              value={Math.round(pickedFood.per100?.carbs_g || 0)}
              unit="г"
            />{" "}
            <span className="opacity-60">/ 100 г</span>
          </div>
          {pickedFood.fromPortion && (
            <div className="text-style-caption text-subtle mt-0.5">
              Оцінка Сержанта з цього запису
            </div>
          )}
          {pickedFood.source === "user" &&
            barcodeOfScannedFood(pickedFood.id) && (
              <ReportSharedProductButton
                barcode={barcodeOfScannedFood(pickedFood.id) ?? ""}
              />
            )}
        </div>
        {/* Продукт «З упаковки» ще не в базі: позначати поки нічого. */}
        {favorites &&
          foodId &&
          !pickedFood.unsaved &&
          !pickedFood.fromPortion && (
            <FavoriteToggle
              name={pickedFood.name ?? ""}
              favorite={favorites.foodIds.has(foodId)}
              onToggle={() => favorites.toggleFood(foodId)}
            />
          )}
        <button
          type="button"
          onClick={onChangeProduct}
          className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-line/40 focus-ring"
          aria-label="Обрати інший продукт"
        >
          <Icon name="close" size="md" aria-hidden />
        </button>
      </div>

      {/* Нутрієнти понад КБЖВ — лише перегляд, лише коли джерело їх дало */}
      {pickedFood.nutrients && (
        <ProductNutrientsRow nutrients={pickedFood.nutrients} />
      )}

      {portions.length > 0 && (
        <div className="pb-2">
          <PortionUnitPicker
            portions={portions}
            unitId={unitId}
            onChange={setUnitId}
          />
        </div>
      )}

      {/* Порція з кроками */}
      <div className="pb-3 flex flex-wrap items-center gap-2">
        <div className="text-style-label text-muted font-semibold shrink-0">
          Скільки зʼїв
        </div>
        {portion ? (
          <PortionQuantityField
            portion={portion}
            grams={pickedGrams}
            setGrams={setPickedGrams}
          />
        ) : (
          <>
            {coarsePointer ? (
              <WheelPicker
                values={wheel.values}
                value={wheel.value}
                onChange={(g) => setPickedGrams(String(g))}
                aria-label="Грами"
                formatValue={(g) => `${g} г`}
                className="w-[92px]"
              />
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Зменшити"
                  onClick={() => {
                    const cur = Number(pickedGrams) || 100;
                    setPickedGrams(
                      String(Math.max(1, cur - (cur > 50 ? 10 : 5))),
                    );
                  }}
                  className={stepButtonClass}
                >
                  −
                </button>
                <div className="relative w-[76px]">
                  <Input
                    size="sm"
                    type="text"
                    inputMode="decimal"
                    value={gramsDraft.value}
                    onChange={gramsDraft.onChange}
                    aria-label="Грами"
                    className="bg-panel px-2 pr-6 text-center tabular-nums"
                  />
                  {/* AI-NOTE: «г» лишається сирим `text-xs`, і це не
                  недогляд проходу типографіки. Це одиниця, приліплена
                  до числа, а не текст: її кегль має відноситись до
                  кегля числа в полі, а не до текстової ролі. Рівно так
                  само влаштований символ валюти в `Money` — 0.72em від
                  суми, а не окрема роль. */}
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-subtle pointer-events-none">
                    г
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Збільшити"
                  onClick={() => {
                    const cur = Number(pickedGrams) || 100;
                    // Та сама стеля, що й для набраного вручну: інакше
                    // `MAX_PORTION_GRAMS` тримає лише один із двох шляхів
                    // вводу, і межа проти зайвого нуля обходиться кнопкою.
                    setPickedGrams(
                      String(
                        Math.min(MAX_PORTION_GRAMS, cur + (cur >= 50 ? 10 : 5)),
                      ),
                    );
                  }}
                  className={stepButtonClass}
                >
                  +
                </button>
              </div>
            )}
            <ChoiceGroup
              size="sm"
              ariaLabel={messages.nutrition.quickPortionsLabel}
              value={
                QUICK_GRAMS.find((g) => Number(pickedGrams) === Number(g)) ??
                null
              }
              onChange={setPickedGrams}
              items={QUICK_GRAMS.map((g) => ({
                value: g,
                label: <span className="tabular-nums">{g}</span>,
              }))}
            />
          </>
        )}
      </div>
      {lastPortion && Number(pickedGrams) === lastPortion.grams && (
        <p className="-mt-1 pb-3 text-style-caption text-muted">
          {messages.nutrition.repeat.lastPortion
            .replace("{grams}", String(lastPortion.grams).replace(".", ","))
            .replace("{date}", lastPortionDate(lastPortion.date))}
        </p>
      )}

      {/*
        Рядка «Live КБЖВ плашки» тут БІЛЬШЕ НЕМАЄ — не забули, прибрали
        свідомо (звіт власника 2026-09-15: «дубль значень КБЖВ при
        підстановці»).

        AI-CONTEXT. Чотири плашки читали `form.kcal/protein_g/fat_g/carbs_g`,
        а `MacrosEditor` рендерить чотири ПОЛЯ з тим самим `form` рівно під
        карткою — тобто ті самі чотири числа стояли одне під одним двічі, і
        мінялись синхронно. Дубль не був задуманий: картка жила на кроці
        «source», всередині `FoodPickerSection`, і плашки були там єдиним
        показом перерахунку. 2026-08-22 картку перенесли на крок «fill»
        (див. AI-CONTEXT у шапці файлу), де вже стояв редактор, — плашки
        приїхали разом і з того дня дублювали його.

        Лишились поля, а не плашки: поля показують ті самі числа, живо
        оновлюються тим самим ефектом перерахунку і при цьому їх можна
        правити. Плашка правитись не вміла, тож із двох поверхонь вона
        була строго біднішою.
      */}
    </div>
  );
}
