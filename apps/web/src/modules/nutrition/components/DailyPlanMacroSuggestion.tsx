/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Notice } from "@shared/components/ui/Notice";
import { messages } from "@shared/i18n/uk";
import { formatNumberUk } from "@sergeant/shared";
import {
  suggestRemainingMacros,
  type NutritionPrefs,
  type SuggestedMacroKey,
} from "@sergeant/nutrition-domain";
import { useBiometrics } from "../../../core/profile/useBiometrics";
import { useLatestBodyWeightKg } from "../../../core/profile/useLatestBodyWeight";
import { useAverageWorkoutKcalPerDay } from "../../../core/profile/useAverageWorkoutKcal";
import {
  computeNutritionTargetsFromBiometrics,
  resolveEffectiveWeightKg,
} from "../lib/tdee";
import { MyNormSheet } from "./MyNormSheet";

const COPY = messages.nutrition.macroSuggest;

const SMALL_ACTION =
  "inline-flex h-9 items-center rounded-[7px] border border-line px-3 pointer-coarse:min-h-[44px] text-style-label font-semibold text-text hover:bg-line/40 focus-ring disabled:opacity-50";

const PREF_KEY: Record<SuggestedMacroKey, keyof NutritionPrefs> = {
  protein_g: "dailyTargetProtein_g",
  fat_g: "dailyTargetFat_g",
  carbs_g: "dailyTargetCarbs_g",
};

const isSet = (v: number | null | undefined) => (v ?? 0) > 0;

interface Props {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  busy?: boolean | undefined;
}

/**
 * Пропозиція решти макро, коли ціль задано не всіма макро (рішення власника
 * 2026-11-29). Нічого не пише сама: «Підставити» заповнює лише порожні поля.
 *
 * Калорії: вписані людиною, інакше норма за біометрією («Моя норма»; коли діє
 * адаптивна, її ціль уже лежить у `dailyTargetKcal`). Немає ні того, ні
 * іншого: підказка з входом в «Мою норму». Нуль макро сюди не належить: це
 * `MissingMacrosHint` (калорії є, макро немає).
 */
export function DailyPlanMacroSuggestion({ prefs, setPrefs, busy }: Props) {
  const { biometrics } = useBiometrics();
  const fizrukWeightKg = useLatestBodyWeightKg();
  const workoutKcal = useAverageWorkoutKcalPerDay();
  const [normOpen, setNormOpen] = useState(false);

  const enteredCount = [
    prefs.dailyTargetProtein_g,
    prefs.dailyTargetFat_g,
    prefs.dailyTargetCarbs_g,
  ].filter(isSet).length;

  const weightKg = resolveEffectiveWeightKg(biometrics, fizrukWeightKg);
  const bioKcal = useMemo(
    () =>
      computeNutritionTargetsFromBiometrics(
        biometrics,
        prefs.adaptiveGoalIntent,
        undefined,
        fizrukWeightKg,
        workoutKcal,
        prefs.weeklyRateKg,
      )?.kcal ?? null,
    [
      biometrics,
      prefs.adaptiveGoalIntent,
      fizrukWeightKg,
      workoutKcal,
      prefs.weeklyRateKg,
    ],
  );

  if (enteredCount < 1 || enteredCount > 2) return null;

  const kcal = isSet(prefs.dailyTargetKcal) ? prefs.dailyTargetKcal : bioKcal;

  if (kcal == null) {
    return (
      <Notice
        tone="ink"
        role="status"
        aria-live="polite"
        className="text-style-caption space-y-2"
        data-testid="macro-suggestion-needs-norm"
      >
        <p className="leading-snug">{COPY.needNorm}</p>
        <button
          type="button"
          className={SMALL_ACTION}
          onClick={() => setNormOpen(true)}
        >
          {COPY.openNorm}
        </button>
        <MyNormSheet open={normOpen} onClose={() => setNormOpen(false)} />
      </Notice>
    );
  }

  const suggestion = suggestRemainingMacros({
    kcal,
    protein_g: prefs.dailyTargetProtein_g,
    fat_g: prefs.dailyTargetFat_g,
    carbs_g: prefs.dailyTargetCarbs_g,
    weightKg,
  });

  if (suggestion.status === "none") return null;

  if (suggestion.status === "exceeds") {
    return (
      <Notice
        tone="ink"
        role="status"
        aria-live="polite"
        className="text-style-caption"
        data-testid="macro-suggestion-exceeds"
      >
        <p className="leading-snug">
          {COPY.exceeds
            .replace("{macroKcal}", formatNumberUk(suggestion.macroKcal))
            .replace("{kcal}", formatNumberUk(suggestion.kcal))}
        </p>
      </Notice>
    );
  }

  const { macros } = suggestion;
  const parts = [
    COPY.kcalPart.replace("{kcal}", formatNumberUk(suggestion.kcal)),
    macros.protein_g != null
      ? COPY.proteinPart.replace("{g}", String(macros.protein_g))
      : null,
    macros.fat_g != null
      ? COPY.fatPart.replace("{g}", String(macros.fat_g))
      : null,
    macros.carbs_g != null
      ? COPY.carbsPart.replace("{g}", String(macros.carbs_g))
      : null,
  ].filter((x): x is string => x != null);

  const apply = () =>
    setPrefs((p) => {
      const next: NutritionPrefs = { ...p, adaptiveGoalEnabled: false };
      if (!isSet(p.dailyTargetKcal)) next.dailyTargetKcal = suggestion.kcal;
      for (const key of Object.keys(macros) as SuggestedMacroKey[]) {
        const field = PREF_KEY[key] as
          "dailyTargetProtein_g" | "dailyTargetFat_g" | "dailyTargetCarbs_g";
        const value = macros[key];
        if (!isSet(p[field]) && value != null) next[field] = value;
      }
      return next;
    });

  return (
    <Notice
      tone="ink"
      role="status"
      aria-live="polite"
      className="text-style-caption space-y-2"
      data-testid="macro-suggestion"
    >
      <p className="leading-snug">
        {COPY.proposal.replace("{parts}", parts.join(", "))}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={apply}
          className={SMALL_ACTION}
        >
          {COPY.apply}
        </button>
      </div>
    </Notice>
  );
}
