/**
 * PackageEntryStep — ручний ввід продукту «з упаковки»: КБЖВ на 100 г з
 * етикетки плюс вага зʼїденої порції.
 *
 * AI-CONTEXT: це один із двох ручних режимів аркуша, і різниця між ними
 * — саме одиниця вводу. Тут числа читаються з етикетки й тому завжди на
 * 100 г; далі вони масштабуються під вагу порції у `PickedFoodCard`.
 * Другий режим («Готова страва») бере КБЖВ одразу за всю порцію і ваги
 * не має взагалі. Раніше цей режим існував, але як згорнутий `<details>`
 * «Створити власний продукт» під полем пошуку, тож люди з упаковкою в
 * руках його не знаходили і йшли у «Ввести вручну», де ті самі числа
 * означають зовсім інше. Не згортай його назад у disclosure.
 *
 * Продукт тут лише будується (`makeFoodProduct`, з позначкою `unsaved`),
 * а в локальну базу його пише `AddMealSheet` разом із записом. «Далі»
 * не пише нічого: запис, скасований після цього кроку, не лишає в пошуку
 * продукт, якого людина не хотіла.
 *
 * Status: Active
 * Last validated: 2026-10-08
 */
import { useState } from "react";
import type { NutritionLabel } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { Switch } from "@shared/components/ui/Switch";
import { useAuthOptional } from "../../../../core/auth/AuthContext";
import { makeFoodProduct } from "../../lib/foodDb/foodDb";
import {
  isShareableBarcode,
  SHARE_NEEDS_ALL_FIELDS,
} from "../../lib/sharedProducts";
import { FoodFields } from "./FoodFields";
import {
  EMPTY_FOOD_DRAFT,
  validateFoodDraft,
  type FoodDraft,
  draftHasAllMacros,
} from "./foodDraft";
import type { PickedFood } from "./FoodPickerSection";
import { LabelPhotoButton } from "./LabelPhotoButton";

function labelField(value: number | null): string | null {
  return value == null ? null : String(Math.round(value * 10) / 10);
}

/** Розпізнане з етикетки лягає поверх чернетки; невидиме не стирає введене. */
export function applyLabelToDraft(
  draft: FoodDraft,
  label: NutritionLabel,
): FoodDraft {
  const name = [label.name, label.brand].filter(Boolean).join(" ").trim();
  return {
    ...draft,
    name: draft.name.trim() ? draft.name : name,
    kcal:
      label.kcal_100g == null
        ? draft.kcal
        : String(Math.round(label.kcal_100g)),
    protein_g: labelField(label.protein_100g) ?? draft.protein_g,
    fat_g: labelField(label.fat_100g) ?? draft.fat_g,
    carbs_g: labelField(label.carbs_100g) ?? draft.carbs_g,
  };
}

interface PackageEntryStepProps {
  /** Назва, знайдена за штрихкодом без КБЖВ, — підставляється в поле назви. */
  initialName?: string | undefined;
  /**
   * Штрихкод, що не знайшовся ніде: продуктом під ним залогінена людина
   * може поділитися зі всіма (spec nutrition-shared-products Р1, Р2).
   */
  barcode?: string | null | undefined;
  /** Обраний продукт — аркуш авто-переходить на крок «fill». */
  onCreated: (product: PickedFood, grams: string) => void;
}

export function PackageEntryStep({
  initialName,
  barcode,
  onCreated,
}: PackageEntryStepProps) {
  const signedIn = Boolean(useAuthOptional()?.user);
  const canShare = signedIn && isShareableBarcode(barcode);
  const [share, setShare] = useState(true);
  const [draft, setDraft] = useState<FoodDraft>(
    initialName ? { ...EMPTY_FOOD_DRAFT, name: initialName } : EMPTY_FOOD_DRAFT,
  );
  // Крок вже змонтовано (вкладка відвідана раніше), а нова назва зі скану
  // приїхала пізніше: підставляємо її, лише поки поле назви порожнє.
  const [seededName, setSeededName] = useState(initialName ?? "");
  if (initialName && initialName !== seededName) {
    setSeededName(initialName);
    setDraft((d) => (d.name.trim() ? d : { ...d, name: initialName }));
  }
  const [grams, setGrams] = useState("100");
  const [err, setErr] = useState("");
  const [portionErrors, setPortionErrors] = useState<Record<string, string>>(
    {},
  );

  function handleSubmit() {
    const result = validateFoodDraft(draft, grams);
    if (!result.ok) {
      setErr(result.error);
      setPortionErrors(result.portionErrors);
      return;
    }
    if (canShare && share && !draftHasAllMacros(draft)) {
      setErr(SHARE_NEEDS_ALL_FIELDS);
      return;
    }
    const serving = result.serving ?? 100;
    const product = makeFoodProduct({
      name: result.name,
      per100: result.per100,
      portions: result.portions,
      // Вага цієї порції стає й типовою для продукту: наступного разу
      // вона підставиться в пошуку, і її знову можна буде змінити.
      defaultGrams: serving,
      ...(canShare && share ? { sharedBarcode: barcode } : {}),
    });
    setDraft(EMPTY_FOOD_DRAFT);
    setGrams("100");
    onCreated({ ...product, unsaved: true }, String(serving));
  }

  return (
    <div className="space-y-3">
      <p className="text-style-body text-muted">
        Введи значення на 100 г з етикетки та вагу зʼїденого.
      </p>
      {signedIn && (
        <LabelPhotoButton
          onRecognized={(label) => {
            setDraft((d) => applyLabelToDraft(d, label));
            setErr("");
            setPortionErrors({});
          }}
        />
      )}
      <FoodFields
        idPrefix="package-food"
        draft={draft}
        portionErrors={portionErrors}
        onChange={(next) => {
          setDraft(next);
          setErr("");
          setPortionErrors({});
        }}
      />
      <label className="block" htmlFor="package-food-grams">
        <span className="mb-1 block text-style-caption text-text">
          Скільки зʼїв, г
        </span>
        <Input
          id="package-food-grams"
          value={grams}
          onChange={(event) => {
            setGrams(event.target.value);
            setErr("");
          }}
          inputMode="decimal"
          maxLength={8}
          showCharCount={false}
        />
      </label>
      {err && (
        <div className="text-style-caption text-danger-strong dark:text-danger">
          {err}
        </div>
      )}
      {canShare && (
        <Switch
          checked={share}
          onChange={setShare}
          label="Поділитися з усіма"
          description="Хто відсканує цей штрихкод, одразу побачить продукт. Твого імені ніхто не побачить."
        />
      )}
      <p className="text-style-body text-subtle">
        Продукт збережеться на цьому пристрої разом із записом і буде доступний
        у пошуку.
      </p>
      <Button
        type="button"
        variant="solid"
        className="w-full min-h-[44px]"
        onClick={handleSubmit}
      >
        Далі
      </Button>
    </div>
  );
}
