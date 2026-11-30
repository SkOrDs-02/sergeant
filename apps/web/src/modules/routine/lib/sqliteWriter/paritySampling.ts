/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Семплінг проби паритету Рутини: перший застосований запис сесії й кожен
 * N-й. Проба не біжить, доки диск не прочитано (кеш тоді неповний, і
 * порівняння з ним дає хибний mismatch), і звіряє SQLite з АКТУАЛЬНИМ станом
 * кешу, а не з давнім `next` запису, що міг уже застаріти.
 */
import {
  defaultRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import {
  recordParityCheck,
  recordReadFallback,
} from "../../../../core/observability/dualWriteTelemetry.js";
import {
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
  isRoutineStateDiskLoaded,
} from "../sqliteReader.js";
import { probeRoutineParity } from "./parity.js";

/** Проба паритету: перший запис сесії, далі кожен N-й. */
export const PARITY_SAMPLE_EVERY = 20;
let appliedRuns = 0;

export function shouldSampleParity(): boolean {
  if (!isRoutineStateDiskLoaded()) return false;
  appliedRuns += 1;
  return appliedRuns === 1 || appliedRuns % PARITY_SAMPLE_EVERY === 0;
}

function cachedRoutineState(): RoutineState {
  const base = defaultRoutineState();
  const full = getCachedSqliteRoutineState();
  return {
    ...base,
    habits: full.habits,
    tags: full.tags,
    categories: full.categories,
    prefs: { ...base.prefs, ...full.prefs },
    habitOrder: full.habitOrder,
    completionNotes: full.completionNotes,
    skips: full.skips,
    counts: full.counts,
    completions: getCachedSqliteCompletions().completions,
  };
}

export async function runParityProbe(
  client: SqliteMigrationClient,
  userId: string,
): Promise<void> {
  try {
    const parity = await probeRoutineParity(
      client,
      userId,
      cachedRoutineState(),
    );
    recordParityCheck("routine", parity.result, parity.details);
  } catch (err) {
    recordReadFallback(
      "routine",
      err instanceof Error
        ? `parity-probe-failed: ${err.message}`
        : "parity-probe-failed",
    );
  }
}

/** Test-only: скинути лічильник семплінгу паритету. */
export function __resetRoutineParitySamplingForTests(): void {
  appliedRuns = 0;
}
