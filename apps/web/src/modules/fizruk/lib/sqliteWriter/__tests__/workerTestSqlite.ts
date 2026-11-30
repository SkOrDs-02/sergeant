/**
 * Тестова база через СПРАВЖНІЙ виконавець воркера (`sqliteWorkerHandler.ts`)
 * і справжній sqlite-wasm у памʼяті, з міграціями Фізрука.
 *
 * На відміну від `testSqlite.ts` (better-sqlite3 без `batch`), цей клієнт
 * має атомарний `batch`, тож адаптер іде прод-шляхом
 * (FULL-20261129-FIZRUK-14). Кожен метод — рівно одне повідомлення
 * воркеру, тож `calls` і є кількість звернень до воркера.
 */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import type { SqliteBatchClient } from "../../../../../core/db/sqliteBatch.js";
import { createSqliteWorkerHandler } from "../../../../../core/db/sqliteWorkerHandler.js";
import type {
  SqliteWorkerCall,
  SqliteWorkerRequest,
  SqliteWorkerResponse,
  SqliteWorkerStatement,
} from "../../../../../core/db/sqliteProtocol.js";
import { migrateFizruk } from "../../clientMigrate.js";

export interface WorkerTestSqlite {
  readonly client: SqliteBatchClient;
  /** Той самий клієнт без `batch`: старий покроковий шлях адаптера. */
  readonly legacyClient: SqliteMigrationClient;
  /** Повідомлення воркеру за типом, від останнього `resetCalls()`. */
  readonly calls: Record<string, number>;
  resetCalls(): void;
  /** Переписати пакет перед відправкою (ін'єкція збою посеред транзакції). */
  rewriteBatch:
    | ((
        statements: readonly SqliteWorkerStatement[],
      ) => SqliteWorkerStatement[])
    | null;
  close(): Promise<void>;
}

export async function createWorkerTestSqlite(): Promise<WorkerTestSqlite> {
  const handle = createSqliteWorkerHandler();
  let nextId = 1;
  const calls: Record<string, number> = {};

  const call = async (request: SqliteWorkerCall) => {
    calls[request.kind] = (calls[request.kind] ?? 0) + 1;
    const response: SqliteWorkerResponse = await handle({
      ...request,
      id: nextId++,
    } as SqliteWorkerRequest);
    if (!response.ok) {
      const err = new Error(response.error.message);
      err.name = response.error.name;
      throw err;
    }
    return response;
  };

  await call({ kind: "openMemory" });

  let rewriteBatch: WorkerTestSqlite["rewriteBatch"] = null;
  const client: SqliteBatchClient = {
    async exec(sql) {
      await call({ kind: "exec", sql });
    },
    async run(sql, params) {
      await call({ kind: "run", sql, bind: params ?? [] });
    },
    async all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<R[]> {
      const response = await call({
        kind: "all",
        sql,
        bind: params ?? [],
        rowMode: "object",
      });
      return (
        response.ok && response.kind === "all" ? Array.from(response.rows) : []
      ) as R[];
    },
    async batch(statements) {
      const sent = rewriteBatch ? rewriteBatch(statements) : statements;
      await call({ kind: "batch", statements: sent });
    },
  };
  const legacyClient: SqliteMigrationClient = {
    exec: client.exec,
    run: client.run,
    all: client.all,
  };

  await migrateFizruk(client);
  return {
    client,
    legacyClient,
    calls,
    resetCalls() {
      for (const k of Object.keys(calls)) delete calls[k];
    },
    get rewriteBatch() {
      return rewriteBatch;
    },
    set rewriteBatch(fn) {
      rewriteBatch = fn;
    },
    async close() {
      await call({ kind: "close" });
    },
  };
}
