import {
  ROUTINE_CLIENT_MIGRATIONS,
  ROUTINE_MIGRATIONS_TABLE,
} from "@sergeant/db-schema/sqlite/migrations";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";
import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "@sergeant/db-schema/migrate/sqlite";

const schemaReady = new WeakMap<SqliteMigrationClient, Promise<void>>();

/** Готує схему Routine і спільної вихідної черги на одному SQLite-клієнті. */
export function migrateRoutine(client: SqliteMigrationClient): Promise<void> {
  const existing = schemaReady.get(client);
  if (existing) return existing;

  const ready = runMigrations({
    adapter: createSqliteAdapter(client),
    files: ROUTINE_CLIENT_MIGRATIONS,
    tableName: ROUTINE_MIGRATIONS_TABLE,
  })
    .then(() => undefined)
    .catch((error: unknown) => {
      schemaReady.delete(client);
      throw error;
    });
  schemaReady.set(client, ready);
  return ready;
}

export type { SqliteMigrationClient };
