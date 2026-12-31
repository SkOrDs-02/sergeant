import { useMemo } from "react";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useBiometrics } from "../../../core/profile/useBiometrics";
import { useFizrukSqliteReadTick } from "../../fizruk/lib/sqliteReadGate";
import {
  readTodayProteinGoal,
  type TodayProteinGoal,
} from "../lib/trainingDayProtein";

/**
 * Ефективна ціль білка на сьогодні, реактивно (`readTodayProteinGoal`).
 *
 * Лише сьогодні: минулі дні білок із ціллю не порівнюють. `baseProteinG`
 * приходить від викликача: це або prefs, або ціль із журналу
 * `nutrition_goal_periods`. Журнал цей хук не пише: надбавка денна.
 */
export function useTrainingDayProtein(
  prefs: NutritionPrefs,
  baseProteinG: number | null | undefined,
): TodayProteinGoal {
  const today = useDeviceDayKey();
  const { biometrics } = useBiometrics();
  // Підписка на кеш fizruk: нове тренування, план чи вага міняють ціль.
  const fizrukCacheTick = useFizrukSqliteReadTick();
  return useMemo(() => {
    void fizrukCacheTick;
    return readTodayProteinGoal(
      prefs,
      baseProteinG,
      today,
      biometrics.weightKg,
    );
  }, [prefs, baseProteinG, today, biometrics.weightKg, fizrukCacheTick]);
}
