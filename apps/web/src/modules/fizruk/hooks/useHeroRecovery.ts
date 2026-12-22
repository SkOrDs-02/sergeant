/** Status: Active */
import { useMemo } from "react";
import {
  forecastFullRecoveryByDate,
  selectHeroRecoveryRows,
} from "@sergeant/fizruk-domain";
import type { useDailyLog } from "./useDailyLog";
import type { useExerciseCatalog } from "./useExerciseCatalog";
import type { useRecovery } from "./useRecovery";
import type { useWorkouts } from "./useWorkouts";

const NO_FORECAST: Readonly<Record<string, string | null>> = {};

/** Рядки відновлення з прогнозом дня: одні й ті самі на Огляді й «Моє тіло». */
export function useHeroRecovery({
  rec,
  workouts,
  musclesUk,
  dailyLogEntries,
}: {
  rec: Pick<ReturnType<typeof useRecovery>, "by" | "injurySites">;
  workouts: ReturnType<typeof useWorkouts>["workouts"];
  musclesUk: ReturnType<typeof useExerciseCatalog>["musclesUk"];
  dailyLogEntries: ReturnType<typeof useDailyLog>["entries"];
}) {
  const rows = useMemo(
    () => selectHeroRecoveryRows(rec.by, rec.injurySites),
    [rec.by, rec.injurySites],
  );

  // Прогноз рахуємо лише для червоних рядків: 21-денний перебір
  // `computeRecoveryBy` не дешевий.
  const recoverByDate = useMemo(
    () =>
      rows.some((r) => r.kind === "muscle" && r.status === "red")
        ? forecastFullRecoveryByDate(
            workouts || [],
            musclesUk,
            undefined,
            dailyLogEntries,
          )
        : NO_FORECAST,
    [rows, workouts, musclesUk, dailyLogEntries],
  );

  return { rows, recoverByDate };
}
