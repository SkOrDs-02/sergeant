/**
 * HubModuleStorageBoot — settings-first and dashboard-first storage boot gate.
 *
 * Problem: Settings sections (`FinykSection`, `RoutineSection`,
 * `NotificationsSection`) and Hub aggregators (`coachSnapshot`,
 * `weeklyDigestAggregates`, `searchSources`) read from SQLite warm caches.
 * The caches are populated by module-level boot hooks inside `FinykApp`,
 * `RoutineApp`, `FizrukApp`, and `NutritionApp`. When the user opens
 * Settings or the Hub Dashboard *before* visiting any module tab, those boot
 * hooks have never fired and all caches are empty.
 *
 * Fix: mount this null-rendering component at the top of `HubSettingsPage`
 * and `HubDashboard` so the storage hooks run in the same React tree as
 * the components that need their data. Auth gating is inside each hook via
 * `useUser()` — if the user is not yet authenticated, all hooks early-exit
 * and retry on the next render when `userId` resolves. Hook ordering is
 * unconditional and stable (no conditional hook calls introduced).
 *
 * Boot hook inventory
 * ─────────────────────────────────────────────────────────────────────────
 * Write registrations (needed by Settings mutation paths):
 *   1. useFinykDualWriteBoot   — registers Finyk dual-write pipeline
 *   2. useRoutineDualWriteBoot — registers Routine dual-write pipeline
 *   3. useFizrukDualWriteBoot — registers Fizruk dual-write pipeline
 *   4. useNutritionDualWriteBoot — registers Nutrition dual-write pipeline
 *
 * Read caches (needed by Settings + Hub Dashboard/Reports/Search):
 *   5. useFinykSqliteReadBoot      — warms Finyk SQLite cache (tx-cats/prefs/…)
 *   6. useFinykMonoMirrorBoot      — warms Finyk Mono-mirror cache (transactions)
 *   7. useRoutineSqliteReadBoot    — warms Routine SQLite cache (habits/completions)
 *   8. useFizrukSqliteReadBoot     — warms Fizruk SQLite cache (workouts/exercises)
 *   9. useNutritionSqliteReadBoot  — warms Nutrition SQLite cache (log/prefs)
 * ─────────────────────────────────────────────────────────────────────────
 *
 * This component is `null`-returning and carries no visible UI.
 */

import { useFinykDualWriteBoot } from "@/modules/finyk/hooks/useFinykDualWriteBoot";
import { useFinykSqliteReadBoot } from "@/modules/finyk/hooks/useFinykSqliteReadBoot";
import { useFinykMonoMirrorBoot } from "@/modules/finyk/hooks/useFinykMonoMirrorBoot";
import { useRoutineDualWriteBoot } from "@/modules/routine/hooks/useRoutineDualWriteBoot";
import { useRoutineSqliteReadBoot } from "@/modules/routine/hooks/useRoutineSqliteReadBoot";
import { useFizrukDualWriteBoot } from "@/modules/fizruk/hooks/useFizrukDualWriteBoot";
import { useFizrukSqliteReadBoot } from "@/modules/fizruk/hooks/useFizrukSqliteReadBoot";
import { useNutritionDualWriteBoot } from "@/modules/nutrition/hooks/useNutritionDualWriteBoot";
import { useNutritionSqliteReadBoot } from "@/modules/nutrition/hooks/useNutritionSqliteReadBoot";

/**
 * Mounts the Finyk / Routine / Fizruk / Nutrition SQLite read-cache
 * and dual-write registration hooks so that Hub aggregators and settings
 * mutations see fresh data even when the user has not yet visited the
 * individual module tabs.
 *
 * Returns `null` — no visible output.
 */
export function HubModuleStorageBoot(): null {
  // Write registrations — must run before any dual-write mutation.
  useFinykDualWriteBoot();
  useRoutineDualWriteBoot();
  useFizrukDualWriteBoot();
  useNutritionDualWriteBoot();

  // Read caches — must run before any SQLite warm-cache read.
  useFinykSqliteReadBoot();
  useFinykMonoMirrorBoot();
  useRoutineSqliteReadBoot();
  useFizrukSqliteReadBoot();
  useNutritionSqliteReadBoot();

  return null;
}
