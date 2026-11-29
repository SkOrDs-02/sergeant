/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Формат дельти `finyk_prefs` живе в ОДНОМУ місці, спільному з сервером:
 * `@sergeant/finyk-domain/domain/prefsDelta` (раніше клієнтська копія
 * розійшлася з доменом). Цей файл лише реекспортує його для локальних
 * імпортів `sqliteWriter`.
 */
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
