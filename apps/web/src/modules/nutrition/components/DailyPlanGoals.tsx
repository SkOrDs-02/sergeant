/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Рядок «Ціль» на «Меню»: згорнутий показує число, розгорнутий тримає
 * підбір за ціллю, поля ккал і БЖВ та попередження до них.
 */
/* eslint-disable sergeant-design/no-cyrillic-jsx-literal -- рядки перенесено з DailyPlanCard.tsx без змін */
import { useState, type Dispatch, type SetStateAction } from "react";
import { formatNumberUk } from "@sergeant/shared";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { Button } from "@shared/components/ui/Button";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { useToast } from "@shared/hooks/useToast";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { applyGoalCommit } from "../lib/goalCommit";
import { DailyPlanGoalSelectors } from "./DailyPlanGoalSelectors";
import { MacroRatioBar } from "./DailyPlanMacros";
import { DailyPlanMacroSuggestion } from "./DailyPlanMacroSuggestion";
import {
  GoalRangeWarning,
  MacroKcalWarning,
  MissingMacrosHint,
} from "./DailyPlanWarnings";
import { GoalNumberInput } from "./GoalNumberInput";
import { useTrainingDayProtein } from "../hooks/useTrainingDayProtein";

const t = nutritionPagesMessages.menu;
const trainingCopy = messages.nutrition.trainingDayNote;

const GOAL_FIELD = {
  dailyTargetKcal: "kcal",
  dailyTargetProtein_g: "protein_g",
  dailyTargetFat_g: "fat_g",
  dailyTargetCarbs_g: "carbs_g",
} as const;

interface DailyPlanGoalsProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  busy?: boolean | undefined;
  dayPlanBusy?: boolean | undefined;
}

export function DailyPlanGoals({
  prefs,
  setPrefs,
  busy,
  dayPlanBusy,
}: DailyPlanGoalsProps) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const todayProtein = useTrainingDayProtein(prefs, prefs.dailyTargetProtein_g);
  const hasTargets = prefs.dailyTargetKcal != null;
  // Холодний старт: поки перший pull іде, набране в полі цілі зітреться
  // приходом prefs з хмари, тож ввід не приймаємо (data-59/60).
  const firstPullLoading = useFirstCloudPullPhase() === "loading";

  // Те саме, що тумблер у налаштуваннях Їжі: перше уточнення без очікування.
  const enableAdaptive = () => {
    setPrefs((p) => ({
      ...p,
      adaptiveGoalEnabled: true,
      adaptiveGoalLastUpdatedAt: null,
    }));
    toast.success(t.adaptiveEnabled);
  };

  return (
    <DisclosureRow
      title={t.goal}
      value={
        <span className="font-normal text-muted">
          {prefs.dailyTargetKcal != null
            ? `${formatNumberUk(prefs.dailyTargetKcal)} ${t.kcal}`
            : firstPullLoading
              ? "…"
              : t.goalEmpty}
        </span>
      }
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <div className="flex">
        <DailyPlanGoalSelectors
          prefs={prefs}
          setPrefs={setPrefs}
          busy={busy}
          dayPlanBusy={dayPlanBusy}
        />
      </div>

      {firstPullLoading && (
        // Поля нижче заблоковані до кінця першого pull; без підпису вони
        // виглядали порожніми «назавжди» (prod-2026-11-30).
        <p role="status" className="text-style-caption text-muted">
          {coreMessages.firstCloudPull.loadingTitle}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        {(
          [
            { key: "dailyTargetKcal", label: "Ккал/день", unit: "" },
            { key: "dailyTargetProtein_g", label: "Білки", unit: "г" },
            { key: "dailyTargetFat_g", label: "Жири", unit: "г" },
            { key: "dailyTargetCarbs_g", label: "Вуглеводи", unit: "г" },
          ] as const
        ).map(({ key, label, unit }) => (
          <div key={key}>
            {/* Підпис стоїть НАД інпутом навмисно: правило «підпис під
                    числом» діє для чисел, які читають, а не для полів, які
                    заповнюють. Усі чотири підписи нейтральні: колір макро
                    живе лише в даних (мова H). */}
            <div className="mb-1 text-style-label text-muted">
              {label}
              {unit && ` (${unit})`}
            </div>
            <GoalNumberInput
              value={prefs[key] ?? null}
              field={GOAL_FIELD[key]}
              onCommit={(v) => setPrefs((p) => applyGoalCommit(p, key, v))}
              aria-label={unit ? `${label} (${unit})` : label}
              disabled={busy || dayPlanBusy || firstPullLoading}
            />
            {/* Поле тримає постійну ціль, а Огляд показує вищу на сьогодні:
                без підпису два числа суперечать одне одному. */}
            {key === "dailyTargetProtein_g" && todayProtein.bonusG > 0 && (
              <p className="mt-1 text-style-caption text-text text-pretty">
                {trainingCopy.field.replace(
                  "{grams}",
                  String(Math.round(todayProtein.proteinGoalG ?? 0)),
                )}
              </p>
            )}
          </div>
        ))}
      </div>
      {!prefs.adaptiveGoalEnabled && (
        // Правка поля вище вимикає уточнення, тож про це сказано тут-таки.
        <div role="status" className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-style-caption text-muted">
            {t.adaptiveOff}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={busy || dayPlanBusy || firstPullLoading}
            onClick={enableAdaptive}
          >
            {t.adaptiveEnable}
          </Button>
        </div>
      )}
      <MacroRatioBar prefs={prefs} />

      <MissingMacrosHint prefs={prefs} setPrefs={setPrefs} busy={busy} />

      <DailyPlanMacroSuggestion prefs={prefs} setPrefs={setPrefs} busy={busy} />

      <MacroKcalWarning prefs={prefs} setPrefs={setPrefs} busy={busy} />

      <GoalRangeWarning prefs={prefs} />

      {/* Рядок «1 900 ккал · Б · Ж · В» під полями повторював їх слово в
              слово, тож лишилась тільки дія скидання (рішення власника
              2026-12-14, аудит екранів з даними). */}
      {hasTargets && (
        <div className="flex justify-end">
          <button
            type="button"
            className="touch-target ml-auto rounded-lg px-1 text-style-label font-semibold text-muted hover:text-text focus-ring"
            onClick={() =>
              setPrefs((p) => ({
                ...p,
                dailyTargetKcal: null,
                dailyTargetProtein_g: null,
                dailyTargetFat_g: null,
                dailyTargetCarbs_g: null,
              }))
            }
          >
            Скинути цілі
          </button>
        </div>
      )}
    </DisclosureRow>
  );
}
