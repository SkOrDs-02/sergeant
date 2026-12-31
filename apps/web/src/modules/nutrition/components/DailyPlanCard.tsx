/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import {
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Button } from "@shared/components/ui/Button";
import { pluralUa } from "@sergeant/shared";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { Measure } from "@shared/components/ui/Measure";
import { SkeletonMealCard } from "@shared/components/ui/Skeleton";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import {
  displayFoodName,
  type NutritionPrefs,
  type PantryItem,
} from "@sergeant/nutrition-domain";
import type {
  NutritionDayPlan,
  NutritionWeekPlan,
} from "../hooks/useNutritionUiState";
import { DailyPlanMacroSummary } from "./DailyPlanMacroSummary";
import { useTrainingDayProtein } from "../hooks/useTrainingDayProtein";
import { TrainingDayProteinNote } from "./TrainingDayProteinNote";
import { buildMacroSummary } from "../lib/planMacroSummary";
import { WeekPlanButton } from "./WeekPlanButton";
import {
  DailyPlanMealRow,
  MEAL_TYPE_ORDER,
  type PlanMeal,
} from "./DailyPlanMealRow";
import { DailyPlanGoals } from "./DailyPlanGoals";
import { PantryModeSelect } from "./PantryModeSelect";
import { KitchenEquipmentSelect } from "./KitchenEquipmentSelect";
import { EquipmentBadges } from "./EquipmentBadges";
import { weekMealEquipment } from "../lib/equipmentDisplay";
import { describePlanFreshness } from "../lib/planFreshness";
import { cancelAiRequest } from "../lib/aiRequestControl";

// Re-export pure validation helpers for tests / consumers that already
// imported them from the original (now slimmed) component module. The
// canonical home is `../lib/dailyPlanValidation.ts`.
export {
  calcGoalRangeIssues,
  calcMacroKcalMismatch,
} from "../lib/dailyPlanValidation";

const t = nutritionPagesMessages.menu;

/** «У коморі 14 продуктів, зокрема куряче філе, рис і броколі.» */
function describePantry(items: PantryItem[]): string {
  if (items.length === 0) return "";
  const names = items
    .map((it) => displayFoodName(it.name))
    .filter(Boolean)
    .slice(0, 3)
    .map((n) => n.charAt(0).toLowerCase() + n.slice(1));
  const named = items.length > 3 && names.length === 3;
  return (named ? t.heroPantryNamed : t.heroPantry)
    .replace("{n}", String(items.length))
    .replace(
      "{products}",
      pluralUa(items.length, nutritionPagesMessages.pantry),
    )
    .replace("{names}", `${names.slice(0, 2).join(", ")} ${t.and} ${names[2]}`);
}

interface WeekPlanDay {
  label?: string;
  note?: string;
  meals?: string[];
  /** Паралельний до `meals` масив приладів; читається через `weekMealEquipment`. */
  mealEquipment?: unknown[];
}

interface DailyPlanCardProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  pantryItems?: PantryItem[];
  busy?: boolean;
  dayPlan?: NutritionDayPlan | null;
  /** Unix ms генерації — підпис свіжості. `null` = мітки немає. */
  dayPlanSavedAt?: number | null;
  dayPlanBusy?: boolean;
  /** Скелетон плану для першої генерації (плану ще немає). */
  planSkeleton?: ReactNode;
  fetchDayPlan: () => void | Promise<void>;
  /** `mealIndex` — позиція страви в `dayPlan.meals` (D1: заміна одного рядка). */
  regenMeal: (
    mealType: string,
    mealIndex?: number,
    mealName?: string,
  ) => void | Promise<void>;
  addMealToLog: (meal: PlanMeal) => void | Promise<void>;
  weekPlan?: NutritionWeekPlan | null;
  weekPlanRaw?: string;
  weekPlanBusy?: boolean;
  fetchWeekPlan: () => void | Promise<void>;
  /** Dismiss callback for the first-run hint banner. */
}

export function DailyPlanCard({
  prefs,
  setPrefs,
  pantryItems,
  busy,
  dayPlan,
  dayPlanSavedAt,
  dayPlanBusy,
  planSkeleton,
  fetchDayPlan,
  regenMeal,
  addMealToLog,
  weekPlan,
  weekPlanRaw,
  weekPlanBusy,
  fetchWeekPlan,
}: DailyPlanCardProps) {
  // Яку страву замінюють зараз: скелетон малюється лише на її місці, решта
  // плану лишається видимою (раніше весь план підміняв скелетон).
  // Рядок ідентифікується позицією в `dayPlan.meals`, а не типом: два перекуси
  // мають один тип, і заміна одного не повинна чіпати другий (D1).
  const [regenIndex, setRegenIndex] = useState<number | null>(null);
  const regeneratingIndex = dayPlanBusy ? regenIndex : null;
  const handleRegen = (
    mealType: string,
    mealIndex: number,
    mealName: string,
  ) => {
    setRegenIndex(mealIndex);
    return regenMeal(mealType, mealIndex, mealName);
  };
  const handleFetchDayPlan = () => {
    setRegenIndex(null);
    return fetchDayPlan();
  };

  const sortedEntries: { meal: PlanMeal; index: number }[] = dayPlan?.meals
    ? (dayPlan.meals as PlanMeal[])
        .map((meal, index) => ({ meal, index }))
        .sort(
          (a, b) =>
            MEAL_TYPE_ORDER.indexOf(String(a.meal.type ?? "")) -
            MEAL_TYPE_ORDER.indexOf(String(b.meal.type ?? "")),
        )
    : [];
  const sortedMeals = sortedEntries;
  const weekPlanDays = Array.isArray(weekPlan?.days)
    ? (weekPlan.days as WeekPlanDay[])
    : [];

  // План навмисно не протухає (`planStorage.ts`), тож заголовок мусить
  // перестати обіцяти «сьогодні», щойно доба змінилась. Без цього єдина
  // помітна користувачеві неправда — саме цей рядок.
  const freshness = describePlanFreshness(dayPlanSavedAt);
  // Свіжий план складено під ціль із надбавкою за тренування, вчорашній - ні.
  const todayProtein = useTrainingDayProtein(prefs, prefs.dailyTargetProtein_g);
  const macroSummary = buildMacroSummary(
    dayPlan,
    freshness.stale
      ? prefs
      : { ...prefs, dailyTargetProtein_g: todayProtein.proteinGoalG },
  );

  // Нотатка моделі часто оцінює макро («білка трохи більше за ціль…») і
  // розходиться з числами. Коли є підсумок і хоч один макро відхилений,
  // підсумок говорить сам, а нотатку не показуємо (D6в).
  const hideNote =
    macroSummary != null && macroSummary.some((r) => r.deviation != null);

  // Копія мусить відповідати режиму комори: обіцяти «з урахуванням продуктів
  // з комори», коли користувач обрав «не враховувати», — це та сама неправда,
  // що й ігнорувати сам вибір.
  const pantryIgnored = prefs.recipePantryMode === "ignore";

  const hasPlan = sortedMeals.length > 0;
  const pantryLine = pantryIgnored
    ? t.heroIgnored
    : describePantry(pantryItems ?? []);

  const actions = (
    <div className="grid gap-2">
      <Button
        type="button"
        variant={hasPlan ? "outline" : "solid"}
        className="w-full"
        onClick={handleFetchDayPlan}
        disabled={busy || dayPlanBusy}
      >
        {dayPlanBusy ? t.busy : hasPlan ? t.again : t.today}
      </Button>
      {dayPlanBusy && (
        <Button
          type="button"
          variant="text"
          size="sm"
          onClick={() => cancelAiRequest("dayPlan")}
        >
          Скасувати
        </Button>
      )}
      {typeof fetchWeekPlan === "function" && (
        <WeekPlanButton
          onClick={fetchWeekPlan}
          disabled={busy || weekPlanBusy}
          busy={weekPlanBusy}
        />
      )}
      {weekPlanBusy && (
        <Button
          type="button"
          variant="text"
          size="sm"
          onClick={() => cancelAiRequest("weekPlan")}
        >
          Скасувати
        </Button>
      )}
      {pantryItems?.length === 0 && !pantryIgnored && (
        <p className="text-style-label">
          Додай продукти в комору, і план їх врахує
        </p>
      )}
    </div>
  );

  return (
    <section aria-label={t.region} className="space-y-7">
      {hasPlan ? null : (
        <div className="space-y-3 rounded-panel bg-nutrition-tint p-4 text-text">
          <h2 className="text-style-title">
            {pantryIgnored ? t.heroTitleAny : t.heroTitle}
          </h2>
          {pantryLine && <p className="text-style-body">{pantryLine}</p>}
          <TrainingDayProteinNote {...todayProtein} />
          {actions}
        </div>
      )}

      {dayPlanBusy && sortedMeals.length === 0 && planSkeleton && (
        // Перша генерація: плану ще нема, тож на його місці скелетон, а
        // «Генерую план…» зі «Скасувати» лишаються вище.
        <div role="status" aria-label={t.busy}>
          {planSkeleton}
        </div>
      )}

      {sortedMeals.length > 0 && (
        <div className="space-y-3">
          <SectionHeading
            as="div"
            size="lg"
            {...(dayPlan?.totalKcal != null && {
              action: (
                <span className="text-style-label text-muted tabular-nums">
                  ~
                  <Measure
                    value={Math.round(dayPlan.totalKcal)}
                    unit="ккал"
                  />{" "}
                  разом
                </span>
              ),
            })}
          >
            {freshness.stale ? "Твій план" : "Твій план на сьогодні"}
          </SectionHeading>
          {freshness.label && (
            <div className="-mt-2 text-style-caption text-muted">
              {freshness.label}
            </div>
          )}

          {dayPlan?.totalKcal != null && prefs.dailyTargetKcal != null && (
            <div>
              <div className="mb-1 flex justify-between text-style-caption text-muted">
                <span>Прогрес до цілі</span>
                {/* Одиниця стоїть один раз на пару чисел — перше йде з
                      порожнім `unit`, але з тими самими `tabular-nums`,
                      інакше чисельник і знаменник читаються різними
                      системами. Той самий прийом, що в `Money` для
                      «сплачено 1 000 з 5 000 ₴». */}
                <span>
                  <Measure value={Math.round(dayPlan.totalKcal)} unit="" /> /{" "}
                  <Measure value={prefs.dailyTargetKcal} unit="ккал" />
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-[3px] bg-line">
                <div
                  className={
                    dayPlan.totalKcal > prefs.dailyTargetKcal * 1.1
                      ? "h-full rounded-[3px] bg-danger transition-[width,background-color]"
                      : "h-full rounded-[3px] bg-chart-nutrition transition-[width,background-color]"
                  }
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (dayPlan.totalKcal / prefs.dailyTargetKcal) * 100,
                      ),
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="divide-y divide-line border-y border-line">
            {sortedMeals.map(({ meal, index }, i) =>
              regeneratingIndex === index ? (
                <div
                  key={`${meal.type}_${i}`}
                  className="py-3"
                  role="status"
                  aria-label="Підбираю нову страву"
                >
                  <SkeletonMealCard shimmer />
                </div>
              ) : (
                <DailyPlanMealRow
                  key={`${meal.type}_${i}`}
                  meal={meal}
                  onAddToLog={addMealToLog}
                  onRegen={(type) =>
                    handleRegen(type, index, String(meal.name ?? ""))
                  }
                  busy={busy || dayPlanBusy}
                  equipmentContext={prefs}
                />
              ),
            )}
          </div>

          {macroSummary && <DailyPlanMacroSummary rows={macroSummary} />}
          {macroSummary && !freshness.stale && (
            <TrainingDayProteinNote {...todayProtein} />
          )}

          {dayPlan?.note && !hideNote && (
            <p className="text-style-caption text-muted">{dayPlan.note}</p>
          )}
        </div>
      )}
      {hasPlan && actions}

      {weekPlanDays.length > 0 && (
        <div>
          <SectionHeading as="div" size="md">
            Тижневий план
          </SectionHeading>
          <div className="mt-2 divide-y divide-line border-t border-line">
            {weekPlanDays.map((d: WeekPlanDay, i: number) => (
              <div
                key={i}
                /* AI-DANGER: `text-sm` — це кегль КОНТЕЙНЕРА, від якого
                     успадковують діти. `text-style-label` замість нього
                     підняв би вагу до 500 на всьому блоці, включно з
                     нотатками, які мають лишатись звичайними. Заміняти
                     можна тільки разом із перебором дітей. */
                className="py-2.5 text-sm"
              >
                <div className="font-semibold text-text">{d.label}</div>
                {d.note && (
                  <div className="text-style-caption text-muted mt-0.5">
                    {d.note}
                  </div>
                )}
                {Array.isArray(d.meals) && d.meals.length > 0 && (
                  <ul className="list-disc pl-4 mt-1 text-style-caption text-text space-y-0.5">
                    {d.meals.map((line: string, j: number) => (
                      <li key={j}>
                        {line}
                        <EquipmentBadges
                          equipment={weekMealEquipment(d, j, prefs)}
                          className="ml-1.5 align-middle"
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI-DANGER: сира відповідь моделі — DEV-ONLY.
                Це діагностика для розробника: неформатований текст від
                LLM, який у продакшн-UI не пояснює людині нічого, зате
                показує їй внутрішню кухню (знахідка PR-N8, аудит
                2026-09-13). `import.meta.env.DEV` статично `false` у
                прод-збірці, тож Vite вирізає гілку цілком — це той самий
                гейт, що в `StandaloneRoutes` для внутрішнього стайлгайду.
                Повертаєш це людям — роби через прапорець і у вигляді,
                який можна прочитати, а не `<pre>{raw}</pre>`. */}
      {import.meta.env.DEV &&
        weekPlanRaw &&
        (!weekPlan?.days || weekPlan.days.length === 0) && (
          <details className="rounded-panel border border-line p-3">
            <summary className="cursor-pointer text-style-caption text-muted">
              Діагностика плану (raw)
            </summary>
            <pre className="mt-2 whitespace-pre-wrap text-style-caption text-muted max-h-48 overflow-auto">
              {weekPlanRaw}
            </pre>
          </details>
        )}

      <div>
        <h2 className="text-style-title text-text">{t.conditions}</h2>
        <DailyPlanGoals
          prefs={prefs}
          setPrefs={setPrefs}
          busy={busy}
          dayPlanBusy={dayPlanBusy}
        />
        <PantryModeSelect
          prefs={prefs}
          setPrefs={setPrefs}
          disabled={busy || dayPlanBusy || weekPlanBusy}
        />

        <KitchenEquipmentSelect
          prefs={prefs}
          setPrefs={setPrefs}
          disabled={busy || dayPlanBusy || weekPlanBusy}
        />
      </div>
    </section>
  );
}
