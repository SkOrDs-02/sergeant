/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Recipe-generator card — prefs form (goal / servings / minutes /
 * exclusions) + "Запропонувати рецепти" CTA + the generated recipe
 * list + the empty-state / error-raw panel.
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
import { Card } from "@shared/components/ui/Card";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { Select } from "@shared/components/ui/Select";
import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import type { RecipeCacheEntry } from "../lib/recipeCache";
import type { RecipeLike } from "./RecipesCard.helpers";
import { PantryModeSelect } from "./PantryModeSelect";
import { KitchenEquipmentSelect } from "./KitchenEquipmentSelect";
import { KitchenPreferredSelect } from "./KitchenPreferredSelect";
import { EquipmentBadges } from "./EquipmentBadges";
import { equipmentLine, readEquipment } from "../lib/equipmentDisplay";
import { InlineAiStatus } from "./InlineAiStatus";
import { useAiRequestActive } from "../lib/aiRequestActivity";
import { cancelAiRequest } from "../lib/aiRequestControl";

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
  recipeCacheEntry?: RecipeCacheEntry<unknown> | null | undefined;
  /** Добірку очищено зміною техніки: у порожньому стані показуємо підказку. */
  equipmentChanged?: boolean | undefined;
  onSave: (r: RecipeLike) => void;
  onAddToLog: (r: RecipeLike, idKey: string) => void;
}

export function GeneratorCard({
  busy,
  prefs,
  setPrefs,
  recommendRecipes,
  recipes,
  recipesTried,
  recipesRaw,
  preferredEquipment,
  onPreferredEquipmentChange,
  err,
  fmtMacro,
  recipeCacheEntry,
  equipmentChanged,
  onSave,
  onAddToLog,
}: GeneratorProps) {
  const recipesRunning = useAiRequestActive("recipes");
  // Разовий вибір живе, поки відкритий екран рецептів: при розмонтуванні
  // (перехід на «План на день», вихід з модуля) скидається.
  const resetPreferred = useRef(onPreferredEquipmentChange);
  useEffect(() => {
    resetPreferred.current = onPreferredEquipmentChange;
  });
  useEffect(() => () => resetPreferred.current?.(null), []);
  return (
    <Card as="section" padding="md">
      <SectionHeading as="div" size="lg">
        Підібрати новий рецепт
      </SectionHeading>
      {/* AI-NOTE: `text-style-caption` тут правильний — це підказка ПІД
          контролом (named-виняток правила `no-sentence-in-caption`), а не
          текст, який читають підряд. Анотацію додано при мержі `main` у
          гілку #1188: `lint-staged` ганяє eslint із `--max-warnings=0` по
          всіх файлах, які мерж заносить у стейдж, тож попередження, що на
          `main` живе тихо (CI лінт warning-и пропускає), блокує будь-який
          мерж-коміт у довгоживучу гілку. Сам текст не змінювався. */}
      <div className="text-style-caption text-muted mt-0.5">
        Обери час, порції та продукти, яких слід уникати.
        {(recipeCacheEntry?.recipes?.length ?? 0) > 0 && (
          <span className="ml-1">
            (є кеш сеансу, натисни «Запропонувати рецепти» для оновлення)
          </span>
        )}
      </div>

      <div className="mt-4 grid gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className={`${FIELD_LABEL} mb-1`}>Ціль</div>
            <Select
              aria-label="Ціль"
              value={prefs.goal}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, goal: e.target.value }))
              }
              disabled={busy}
            >
              <option value="balanced">Збалансовано</option>
              <option value="high_protein">Більше білка</option>
              <option value="low_cal">Менше калорій</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-style-label text-muted mb-1">Порції</div>
              <BoundedIntField
                value={prefs.servings}
                {...RECIPE_SERVINGS_RANGE}
                aria-label="Порції"
                onCommit={(n) => setPrefs((p) => ({ ...p, servings: n }))}
                disabled={busy}
              />
            </div>
            <div>
              <div className="text-style-label text-muted mb-1">Хвилин</div>
              <BoundedIntField
                value={prefs.timeMinutes}
                {...RECIPE_MINUTES_RANGE}
                aria-label="Хвилин"
                onCommit={(n) => setPrefs((p) => ({ ...p, timeMinutes: n }))}
                disabled={busy}
              />
            </div>
          </div>
        </div>

        <div>
          <div className="text-style-label text-muted mb-1">
            Не використовувати / алергени
          </div>
          <Input
            value={prefs.exclude}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, exclude: e.target.value }))
            }
            placeholder="Продукти"
            disabled={busy}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="recipe-meal-type" className={`${FIELD_LABEL} mb-1`}>
              Прийом їжі
            </label>
            <Select
              id="recipe-meal-type"
              aria-label="Прийом їжі"
              value={prefs.recipeMealType}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  recipeMealType: e.target
                    .value as NutritionPrefs["recipeMealType"],
                }))
              }
              disabled={busy}
            >
              <option value="any">Будь-який</option>
              <option value="breakfast">Сніданок</option>
              <option value="lunch">Обід</option>
              <option value="dinner">Вечеря</option>
              <option value="snack">Перекус</option>
            </Select>
          </div>
          <PantryModeSelect prefs={prefs} setPrefs={setPrefs} disabled={busy} />
        </div>

        <KitchenEquipmentSelect
          prefs={prefs}
          setPrefs={setPrefs}
          disabled={busy}
        />
        {onPreferredEquipmentChange && (
          <KitchenPreferredSelect
            prefs={prefs}
            value={preferredEquipment}
            onChange={onPreferredEquipmentChange}
            disabled={busy}
          />
        )}

        <p className="text-style-label text-muted break-words">
          {messages.nutrition.pantryMode[prefs.recipePantryMode]} · Виключення:{" "}
          {prefs.exclude?.trim() || "не задано"}
        </p>
        <Button
          type="button"
          variant="solid"
          className="w-full"
          onClick={recommendRecipes}
          disabled={busy}
        >
          Запропонувати рецепти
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
            Рецептів не повернулося. Спробуй натиснути «Розібрати» або додати
            2–3 базові продукти (яйця/крупа/овочі).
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
      </div>
    </Card>
  );
}
