/** Status: Active */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateFinyk } from "@/modules/finyk/lib/clientMigrate";
import { migrateFizruk } from "@/modules/fizruk/lib/clientMigrate";
import { migrateNutrition } from "@/modules/nutrition/lib/clientMigrate";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { invalidatePullTableSchemas } from "./applyPullOp";

const readiness = new WeakMap<SqliteMigrationClient, Promise<void>>();

/** Готує таблиці до першого pull, навіть якщо екрани модулів ще не відкривали. */
export function ensurePullSchemas(
  client: SqliteMigrationClient,
): Promise<void> {
  const existing = readiness.get(client);
  if (existing) return existing;

  const ready = (async () => {
    await migrateRoutine(client);
    await migrateFinyk(client);
    await migrateFizruk(client);
    await migrateNutrition(client);
  })()
    .finally(() => invalidatePullTableSchemas(client))
    .catch((error: unknown) => {
      readiness.delete(client);
      throw error;
    });

  readiness.set(client, ready);
  return ready;
}
