/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Атомарний пакет записів поверх `SqliteMigrationClient`
 * (FULL-20261129-FIZRUK-14).
 *
 * AI-CONTEXT: `SqliteMigrationClient` із `@sergeant/db-schema` має лише
 * `{exec, run, all}`, і розширювати спільний контракт пакета заради одного
 * споживача немає потреби. Клієнт бази у вебі (`sqlite.ts`,
 * `makeMigrationClient`) додатково вміє `batch`: кілька стейтментів однією
 * транзакцією у воркері. Хто хоче атомарності, перевіряє здатність через
 * {@link supportsAtomicBatch}; клієнт без неї (тестові обгортки, моки)
 * лишається на старому покроковому шляху.
 *
 * Лише типи й одна функція-перевірка: файл може опинитись на eager-шляху.
 */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import type { SqliteBatchStatement } from "./sqliteConnection.js";

export type { SqliteBatchStatement };

export interface SqliteAtomicBatch {
  /**
   * Виконати стейтменти однією транзакцією: лягають усі або жоден. Між
   * ними не вклинюється жоден інший запит до бази. Кидає, якщо транзакцію
   * вже відкрив хтось інший (тоді не застосовано нічого).
   */
  batch(statements: readonly SqliteBatchStatement[]): Promise<void>;
}

export type SqliteBatchClient = SqliteMigrationClient & SqliteAtomicBatch;

export function supportsAtomicBatch(
  client: SqliteMigrationClient,
): client is SqliteBatchClient {
  return typeof (client as Partial<SqliteAtomicBatch>).batch === "function";
}
