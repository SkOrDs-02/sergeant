import { useMemo } from "react";
import {
  addDeviceDays,
  resolveTrainingDayProtein,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useBiometrics } from "../../../core/profile/useBiometrics";
import { getCachedFizrukSqliteState } from "../../fizruk/lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../../fizruk/lib/sqliteReadGate";
import {
  collectWeights,
  latestWeightKg,
  pointDay,
} from "./useAdaptiveNutritionGoal";

export interface TrainingDayProteinState {
  /** Ефективна ціль білка на сьогодні; `null`, коли базової цілі немає. */
  proteinGoalG: number | null;
  /** Скільки додано до базової цілі, г; 0, коли надбавка не діє. */
  bonusG: number;
}

/**
 * Ефективна ціль білка на сьогодні.
 *
 * Сигнал: у Фізруку є ЗАВЕРШЕНЕ тренування, що почалось сьогодні за
 * годинником пристрою (ADR-0078). Читається той самий кеш fizruk і та сама
 * вага (вікно 14 днів + вага з профілю як запасна), що й в адаптивній нормі.
 *
 * Вибір щодо минулих днів: лише сьогодні. Єдина поверхня з денною ціллю
 * білка, що порівнюється з фактом, - «Огляд» за сьогодні; минулі дні білок
 * з ціллю не порівнюють, тож перерахунок для них нічого б не показав.
 *
 * `baseProteinG` приходить від викликача: це або prefs, або ціль із журналу
 * `nutrition_goal_periods`. Журнал цей хук не пише: надбавка денна.
 */
export function useTrainingDayProtein(
  prefs: NutritionPrefs,
  baseProteinG: number | null | undefined,
): TrainingDayProteinState {
  const today = useDeviceDayKey();
  const { biometrics } = useBiometrics();
  // Підписка на кеш fizruk: нове тренування чи вага мають перерахувати ціль.
  const fizrukCacheTick = useFizrukSqliteReadTick();
  const enabled = prefs.trainingDayProteinEnabled;

  const signal = useMemo(() => {
    void fizrukCacheTick;
    if (!enabled) return { isTrainingDay: false, weightKg: null };
    const cache = getCachedFizrukSqliteState();
    const isTrainingDay = cache.workouts.some(
      (w) => !!w.endedAt && pointDay(w.startedAt) === today,
    );
    const weights = collectWeights(addDeviceDays(today, -13), today);
    return { isTrainingDay, weightKg: latestWeightKg(weights) };
  }, [enabled, fizrukCacheTick, today]);

  return useMemo(() => {
    const result = resolveTrainingDayProtein({
      baseProteinG,
      enabled,
      isTrainingDay: signal.isTrainingDay,
      weightKg: signal.weightKg ?? biometrics.weightKg,
    });
    return { proteinGoalG: result.proteinG, bonusG: result.bonusG };
  }, [baseProteinG, enabled, signal, biometrics.weightKg]);
}
