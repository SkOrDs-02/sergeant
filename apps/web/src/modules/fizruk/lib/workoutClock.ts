// Status: Active. Не підтверджуємо зміни, які відкине LWW через час пристрою.
import type { ToastApi } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { getCachedFizrukSqliteState } from "./sqliteReader";

export function checkWorkoutClock(
  id: string,
  toast: ToastApi,
  action: "finish" | "delete",
): boolean {
  const version = getCachedFizrukSqliteState().workoutVersions?.get(id);
  if (version && Date.parse(version) > Date.now()) {
    const copy = messages.fizruk.workoutHistory;
    toast.warning(
      action === "finish" ? copy.finishClockWarning : copy.deleteClockWarning,
    );
    return false;
  }
  return true;
}
