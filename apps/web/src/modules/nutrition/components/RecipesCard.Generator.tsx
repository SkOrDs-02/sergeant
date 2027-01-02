/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Генератор рецептів: дія зверху з реченням, що буде враховано, добірка під
 * нею, умови рядками нижче (рішення власника 2026-12-24).
 *
 * Extracted in page-audit-08 F7 split (see
 * docs/audits/2026-05-13-page-audit-08-nutrition.md).
 */
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { pluralUa } from "@sergeant/shared";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Input } from "@shared/components/ui/Input";
import { Button } from "@shared/components/ui/Button";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import type { RecipeLike } from "./RecipesCard.helpers";
import { SelectRow } from "./SelectRow";
import { PantryModeSelect } from "./PantryModeSelect";
import { KitchenEquipmentSelect } from "./KitchenEquipmentSelect";
import { KitchenPreferredSelect } from "./KitchenPreferredSelect";
import { EquipmentBadges } from "./EquipmentBadges";
import { equipmentLine, readEquipment } from "../lib/equipmentDisplay";
import { InlineAiStatus } from "./InlineAiStatus";
import { useAiRequestActive } from "../lib/aiRequestActivity";
import { cancelAiRequest } from "../lib/aiRequestControl";

const t = nutritionPagesMessages.recipes;

/** «1 порція, до 25 хв, переважно з комори.»: що врахує добірка. */
export function describeRecipeRequest(prefs: NutritionPrefs): string {
  const servings = Number(prefs.servings) || 1;
  const minutes = Number(prefs.timeMinutes) || 0;
  const meal = prefs.recipeMealType;
  const excluded = prefs.exclude?.trim();
  const line = [
    `${servings} ${pluralUa(servings, t.servingsShort)}`,
    minutes > 0 && t.upTo.replace("{n}", String(minutes)),
    meal !== "any" && t.forMeal[meal],
    t.pantry[prefs.recipePantryMode],
    (prefs.goal === "high_protein" || prefs.goal === "low_cal") &&
      t.forGoal[prefs.goal],
    excluded && t.without.replace("{list}", excluded),
  ]
    .filter(Boolean)
    .join(", ");
  return `${line}.`;
}

/** Межі полів генератора: порції 1..20, хвилини 0..600. */
const RECIPE_SERVINGS_RANGE = { min: 1, max: 20 } as const;
const RECIPE_MINUTES_RANGE = { min: 0, max: 600 } as const;

interface BoundedIntFieldProps {
  value: number | string;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  disabled?: boolean | undefined;
  "aria-label": string;
}

/**
 * Ціле число з локальною чернеткою. Раніше кожен символ одразу йшов у prefs:
 * порожнє поле ставало 1/0 (тож «4» поверх давало «14»), а «1.5» — «15».
 * Тепер у чернетці лише цифри й роздільник (дробове округлюється), а коміт з межами — на blur або Enter.
 */
function BoundedIntField({
  value,
  min,
  max,
  onCommit,
  disabled,
  "aria-label": ariaLabel,
}: BoundedIntFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const latest = useRef({ value, min, max, onCommit });
  useEffect(() => {
    latest.current = { value, min, max, onCommit };
  });
  const flush = () => {
    const raw = draftRef.current;
    if (raw === null) return;
    draftRef.current = null;
    const l = latest.current;
    const parsed = Number(raw.replace(",", "."));
    const n = Number.isFinite(parsed) ? parsed : l.min;
    const next = Math.min(l.max, Math.max(l.min, Math.round(n)));
    if (next !== Number(l.value)) l.onCommit(next);
  };
  const commit = () => {
    setDraft(null);
    flush();
  };
  // Розмонтування посеред набору не губить значення (як `GoalNumberInput`).
  useEffect(() => flush, []);
  return (
    <Input
      value={draft ?? String(value)}
      onChange={(e) => {
        const next = e.target.value.replace(/[^\d.,]/g, "");
        draftRef.current = next;
        setDraft(next);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      inputMode="numeric"
      aria-label={ariaLabel}
      disabled={disabled}
    />
  );
}

interface GeneratorProps {
  busy?: boolean | undefined;
  prefs: NutritionPrefs;
  prefsWritable?: boolean;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  recommendRecipes: () => void | Promise<void>;
  recipes: RecipeLike[];
  recipesTried?: boolean | undefined;
  recipesRaw?: string | undefined;
  /** Разовий вибір «сьогодні готую в…»; не зберігається, див. `NutritionApp`. */
  preferredEquipment?: string | null | undefined;
  onPreferredEquipmentChange?: ((value: string | null) => void) | undefined;
  err?: string | null | undefined;
  fmtMacro: (v: unknown) => string | number;
  /** Добірку очищено зміною техніки: у порожньому стані показуємо підказку. */
  equipmentChanged?: boolean | undefined;
  onSave: (r: RecipeLike) => void;
  onAddToLog: (r: RecipeLike, idKey: string) => void;
}

export function GeneratorCard({
  busy,
  prefs,
  prefsWritable = true,
  setPrefs,
  recommendRecipes,
  recipes,
  recipesTried,
  recipesRaw,
  preferredEquipment,
  onPreferredEquipmentChange,
  err,
  fmtMacro,
  equipmentChanged,
  onSave,
  onAddToLog,
}: GeneratorProps) {
  const recipesRunning = useAiRequestActive("recipes");
  const prefsDisabled = busy || !prefsWritable;
  // Разовий вибір живе, поки відкритий екран рецептів: при розмонтуванні
  // (перехід на «План на день», вихід з модуля) скидається.
  const resetPreferred = useRef(onPreferredEquipmentChange);
  useEffect(() => {
    resetPreferred.current = onPreferredEquipmentChange;
  });
  useEffect(() => () => resetPreferred.current?.(null), []);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const toggleRow = (id: string) =>
    setOpenRow((cur) => (cur === id ? null : id));
  const muted = (value: string) => (
    <span className="font-normal text-muted">{value}</span>
  );
  const excluded = prefs.exclude?.trim() ?? "";
  const minutes = Number(prefs.timeMinutes) || 0;

  return (
    <div className="space-y-7">
      <div className="space-y-3 rounded-panel bg-nutrition-tint p-4 text-text">
        <h2 className="text-style-title">{t.heroTitle}</h2>
        <p className="text-style-body wrap-break-word">
          {describeRecipeRequest(prefs)}
        </p>
        <Button
          type="button"
          variant="solid"
          className="w-full"
          onClick={recommendRecipes}
          disabled={busy}
        >
          {t.suggest}
        </Button>
        {recipesRunning && (
          <InlineAiStatus
            text="Генерую рецепти…"
            onCancel={() => cancelAiRequest("recipes")}
          />
        )}

        {equipmentChanged && !recipesTried && !busy && recipes.length === 0 && (
          <div role="status" className="text-style-caption text-muted">
            {messages.nutrition.kitchenEquipment.changedHint}
          </div>
        )}
      </div>

      {recipes.length > 0 && (
        <div className="divide-y divide-line border-y border-line">
          {recipes.map((r, idx) => {
            const equipment = readEquipment(r.equipment, prefs);
            const equipmentText = equipment ? equipmentLine(equipment) : null;
            return (
              <div key={r.id || idx} className="overflow-hidden py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                    <div className="text-style-body font-semibold text-text wrap-break-word">
                      {r.title || `Рецепт ${idx + 1}`}
                    </div>
                    <div className="text-style-caption text-muted mt-1">
                      {r.timeMinutes ? `${r.timeMinutes} хв` : "—"} ·{" "}
                      {r.servings ? `${r.servings} порц.` : "—"}
                    </div>
                    {equipment && (
                      <div className="mt-1 grid gap-1">
                        <EquipmentBadges equipment={equipment} />
                        {equipmentText && (
                          <div className="text-style-caption text-muted">
                            {equipmentText}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {r.macros?.kcal != null && (
                    <div className="shrink-0 text-style-caption text-muted">
                      <div className="text-style-caption text-muted">
                        ≈ ккал / порція
                      </div>
                      <div className="text-style-body font-medium text-text tabular-nums">
                        {fmtMacro(r.macros.kcal)}
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2 flex-wrap basis-full sm:basis-auto">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onSave(r)}
                      disabled={busy}
                    >
                      Зберегти
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onAddToLog(r, r.id || r.title || String(idx))
                      }
                      disabled={busy}
                    >
                      У журнал
                    </Button>
                  </div>
                </div>

                {Array.isArray(r.ingredients) && r.ingredients.length > 0 && (
                  <div className="mt-3 text-style-body text-text wrap-break-word">
                    <div className="text-style-label text-muted mb-1">
                      Інгредієнти
                    </div>
                    {r.ingredients.join(", ")}
                  </div>
                )}

                {Array.isArray(r.steps) && r.steps.length > 0 && (
                  <div className="mt-3 text-style-body text-text">
                    <div className="text-style-label text-muted mb-1">
                      Кроки
                    </div>
                    <ol className="list-decimal pl-5 space-y-1">
                      {r.steps.slice(0, 10).map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  </div>
                )}

                {Array.isArray(r.tips) && r.tips.length > 0 && (
                  <div className="mt-3 text-style-body text-text">
                    <div className="text-style-label text-muted mb-1">
                      Поради
                    </div>
                    <ul className="list-disc pl-5 space-y-1">
                      {r.tips.slice(0, 6).map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {recipesTried && !busy && recipes.length === 0 && !err && (
        <div className="text-style-label text-muted">
          Рецептів не повернулося. Спробуй натиснути «Розібрати» або додати 2–3
          базові продукти (яйця/крупа/овочі).
          {/* AI-DANGER: сира відповідь моделі — DEV-ONLY.
                Це діагностика для розробника: неформатований текст від
                LLM, який у продакшн-UI не пояснює людині нічого, зате
                показує їй внутрішню кухню (знахідка PR-N8, аудит
                2026-09-13). `import.meta.env.DEV` статично `false` у
                прод-збірці, тож Vite вирізає гілку цілком — це той самий
                гейт, що в `StandaloneRoutes` для внутрішнього стайлгайду.
                Повертаєш це людям — роби через прапорець і у вигляді,
                який можна прочитати, а не `<pre>{raw}</pre>`. */}
          {import.meta.env.DEV && recipesRaw && (
            <details className="mt-3">
              <summary className="cursor-pointer text-style-caption text-muted hover:text-text">
                Показати діагностику (сира відповідь ШІ)
              </summary>
              <pre className="mt-2 whitespace-pre-wrap text-style-caption leading-snug text-muted border border-line rounded-panel p-3 max-h-64 overflow-auto">
                {recipesRaw}
              </pre>
            </details>
          )}
        </div>
      )}

      <div>
        <h2 className="text-style-title text-text">
          {nutritionPagesMessages.menu.conditions}
        </h2>
        <SelectRow
          id="recipe-goal"
          label={t.goal}
          value={prefs.goal}
          options={Object.entries(t.goals).map(([value, label]) => ({
            value,
            label,
          }))}
          onChange={(goal) => setPrefs((p) => ({ ...p, goal }))}
          disabled={prefsDisabled}
        />
        <DisclosureRow
          title={t.servingsAndTime}
          value={muted(
            [prefs.servings, minutes > 0 && `${minutes} ${t.minutesShort}`]
              .filter(Boolean)
              .join(" · "),
          )}
          open={openRow === "size"}
          onToggle={() => toggleRow("size")}
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-style-label text-muted mb-1">
                {t.servings}
              </div>
              <BoundedIntField
                value={prefs.servings}
                {...RECIPE_SERVINGS_RANGE}
                aria-label={t.servings}
                onCommit={(n) => setPrefs((p) => ({ ...p, servings: n }))}
                disabled={prefsDisabled}
              />
            </div>
            <div>
              <div className="text-style-label text-muted mb-1">
                {t.minutes}
              </div>
              <BoundedIntField
                value={prefs.timeMinutes}
                {...RECIPE_MINUTES_RANGE}
                aria-label={t.minutes}
                onCommit={(n) => setPrefs((p) => ({ ...p, timeMinutes: n }))}
                disabled={prefsDisabled}
              />
            </div>
          </div>
        </DisclosureRow>
        <DisclosureRow
          title={t.exclude}
          {...(excluded
            ? { caption: excluded }
            : { value: muted(t.excludeEmpty) })}
          open={openRow === "exclude"}
          onToggle={() => toggleRow("exclude")}
        >
          <Input
            value={prefs.exclude}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, exclude: e.target.value }))
            }
            placeholder={t.excludePlaceholder}
            aria-label={t.exclude}
            disabled={prefsDisabled}
          />
        </DisclosureRow>
        <SelectRow
          id="recipe-meal-type"
          label={t.mealType}
          value={prefs.recipeMealType}
          options={(
            Object.keys(t.mealTypes) as NutritionPrefs["recipeMealType"][]
          ).map((value) => ({ value, label: t.mealTypes[value] }))}
          onChange={(recipeMealType) =>
            setPrefs((p) => ({ ...p, recipeMealType }))
          }
          disabled={prefsDisabled}
        />
        {/* Комора й техніка спільні з «Меню»: зміна діє в обох місцях. */}
        <PantryModeSelect
          prefs={prefs}
          setPrefs={setPrefs}
          disabled={prefsDisabled}
        />
        <KitchenEquipmentSelect
          prefs={prefs}
          setPrefs={setPrefs}
          disabled={prefsDisabled}
        />
        {onPreferredEquipmentChange && (
          <div className="pt-3 empty:hidden">
            <KitchenPreferredSelect
              prefs={prefs}
              value={preferredEquipment}
              onChange={onPreferredEquipmentChange}
              disabled={busy}
            />
          </div>
        )}
      </div>
    </div>
  );
}
