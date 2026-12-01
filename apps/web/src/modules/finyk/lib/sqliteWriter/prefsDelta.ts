/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Формат дельти `finyk_prefs` живе в ОДНОМУ місці, спільному з сервером:
 * `@sergeant/finyk-domain/domain/prefsDelta` (раніше клієнтська копія
 * розійшлася з доменом). Цей файл лише реекспортує його для локальних
 * імпортів `sqliteWriter`.
 */
import {
  columnsFromRow,
  legacyFullToDelta,
  type FinykPrefsDelta,
} from "@sergeant/finyk-domain/domain/prefsDelta";

/** Повний знімок prefs → add-only дельта (для записів журналу до-дельтової збірки). */
export function legacyDeltaOfSnapshot(prefs: {
  readonly monthlyPlanJson?: string | null;
  readonly showBalance: boolean;
  readonly excludedStatTxIdsJson?: string | null;
  readonly dismissedRecurringJson?: string | null;
  readonly prefsJson?: string | null;
}): FinykPrefsDelta {
  return legacyFullToDelta(
    columnsFromRow({
      monthly_plan_json: prefs.monthlyPlanJson ?? "{}",
      show_balance: prefs.showBalance ? 1 : 0,
      excluded_stat_tx_ids_json: prefs.excludedStatTxIdsJson ?? "[]",
      dismissed_recurring_json: prefs.dismissedRecurringJson ?? "[]",
      prefs_json: prefs.prefsJson ?? "{}",
    }),
  );
}

export {
  applyPrefsDeltaToColumns,
  computePrefsDelta,
  FINYK_PREFS_DELTA_FIELD,
  FINYK_PREFS_MERGED_FIELD,
  isPrefsDelta,
  type FinykPrefsDelta,
  type IdSetDelta,
  type PrefsColumns,
  type PrefsLike,
} from "@sergeant/finyk-domain/domain/prefsDelta";
