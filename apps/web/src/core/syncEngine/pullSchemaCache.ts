/** @status Active */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

interface PullSchemaCache {
  columns: Map<string, string[]>;
  primaryKeys: Map<string, string[]>;
}

let cachesByClient = new WeakMap<SqliteMigrationClient, PullSchemaCache>();

function getCache(client: SqliteMigrationClient): PullSchemaCache {
  let cache = cachesByClient.get(client);
  if (!cache) {
    cache = { columns: new Map(), primaryKeys: new Map() };
    cachesByClient.set(client, cache);
  }
  return cache;
}

export async function getTableColumns(
  client: SqliteMigrationClient,
  table: string,
): Promise<string[]> {
  const { columns } = getCache(client);
  const cached = columns.get(table);
  if (cached) return cached;
  const info = await client.all<{ name: string }>(
    "SELECT name FROM pragma_table_info(?)",
    [table],
  );
  const cols = info.map((row) => row.name);
  // Порожній результат може означати, що міграція ще не створила таблицю.
  if (cols.length > 0) columns.set(table, cols);
  return cols;
}

export async function getPrimaryKeyColumns(
  client: SqliteMigrationClient,
  table: string,
): Promise<string[]> {
  const { primaryKeys } = getCache(client);
  const cached = primaryKeys.get(table);
  if (cached) return cached;
  const info = await client.all<{ name: string; pk: number }>(
    "SELECT name, pk FROM pragma_table_info(?)",
    [table],
  );
  const pk = info
    .filter((row) => row.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((row) => row.name);
  if (pk.length > 0) primaryKeys.set(table, pk);
  return pk;
}

/** Незавершений PRAGMA може оновити лише відʼєднаний старий кеш. */
export function invalidatePullSchema(client: SqliteMigrationClient): void {
  cachesByClient.delete(client);
}

export function __resetApplyPullOpCachesForTests(): void {
  cachesByClient = new WeakMap();
}
