import { describe, expect, it } from "vitest";

import { createSqliteWorkerHandler } from "./sqliteWorkerHandler";
import type {
  SqliteWorkerCall,
  SqliteWorkerRequest,
  SqliteWorkerResponse,
} from "./sqliteProtocol";

/**
 * Повідомлення `batch` (FULL-20261129-FIZRUK-14): стейтменти однією
 * транзакцією на справжньому sqlite-wasm у памʼяті воркера.
 */
async function openHandler() {
  const handle = createSqliteWorkerHandler();
  let id = 1;
  // Як `sqliteWorker.ts`: виняток виконавця стає відповіддю `ok: false`.
  const call = (request: SqliteWorkerCall): Promise<SqliteWorkerResponse> => {
    const reqId = id++;
    return handle({ ...request, id: reqId } as SqliteWorkerRequest).catch(
      (err: unknown) => ({
        id: reqId,
        ok: false as const,
        error: { name: "Error", message: String(err), resultCode: null },
      }),
    );
  };
  await call({ kind: "openMemory" });
  await call({ kind: "exec", sql: "CREATE TABLE t (id TEXT PRIMARY KEY)" });
  const ids = async () => {
    const res = await call({
      kind: "all",
      sql: "SELECT id FROM t ORDER BY id",
      bind: [],
      rowMode: "array",
    });
    return res.ok && res.kind === "all"
      ? res.rows.map((r) => (r as unknown[])[0])
      : null;
  };
  return { call, ids };
}

describe("sqlite worker: batch", () => {
  it("комітить усі стейтменти разом", async () => {
    const { call, ids } = await openHandler();
    const res = await call({
      kind: "batch",
      statements: [
        { sql: "INSERT INTO t (id) VALUES (?)", bind: ["a"] },
        { sql: "INSERT INTO t (id) VALUES (?)", bind: ["b"] },
      ],
    });
    expect(res).toMatchObject({ ok: true, kind: "batch" });
    expect(await ids()).toEqual(["a", "b"]);
  });

  it("збій посередині відкочує весь пакет", async () => {
    const { call, ids } = await openHandler();
    const res = await call({
      kind: "batch",
      statements: [
        { sql: "INSERT INTO t (id) VALUES (?)", bind: ["a"] },
        { sql: "INSERT INTO missing (id) VALUES (?)", bind: ["b"] },
      ],
    });
    expect(res.ok).toBe(false);
    expect(await ids()).toEqual([]);
    // Зʼєднання придатне далі: транзакції не лишилось.
    await call({
      kind: "batch",
      statements: [{ sql: "INSERT INTO t (id) VALUES (?)", bind: ["c"] }],
    });
    expect(await ids()).toEqual(["c"]);
  });

  it("чужу відкриту транзакцію не чіпає: пакет падає, чужий запис живий", async () => {
    const { call, ids } = await openHandler();
    await call({ kind: "exec", sql: "BEGIN" });
    await call({
      kind: "run",
      sql: "INSERT INTO t (id) VALUES (?)",
      bind: ["x"],
    });
    const res = await call({
      kind: "batch",
      statements: [{ sql: "INSERT INTO t (id) VALUES (?)", bind: ["y"] }],
    });
    expect(res.ok).toBe(false);
    await call({ kind: "exec", sql: "COMMIT" });
    expect(await ids()).toEqual(["x"]);
  });

  it("невідомий kind: помилка SqliteWorkerUnknownKind, а не undefined", async () => {
    const handle = createSqliteWorkerHandler();
    await expect(
      handle({ id: 1, kind: "teleport" } as unknown as SqliteWorkerRequest),
    ).rejects.toMatchObject({ name: "SqliteWorkerUnknownKind" });
  });

  it("відкриття повідомляє, що воркер уміє batch", async () => {
    const { call } = await openHandler();
    const res = await call({ kind: "openMemory" });
    expect(res).toMatchObject({
      ok: true,
      kind: "open",
      result: { batch: true, migrate: true },
    });
  });
});

describe("sqlite worker: migrate", () => {
  const migration = {
    kind: "migrate" as const,
    checkSql: "SELECT id FROM t WHERE id = ? LIMIT 1",
    insertSql: "INSERT INTO t (id) VALUES (?)",
    name: "001",
    sql: "CREATE TABLE sample (v TEXT); ALTER TABLE sample ADD COLUMN n INTEGER;",
  };

  it("повтор із застарілим знімком журналу не запускає DDL удруге", async () => {
    const { call, ids } = await openHandler();
    expect((await call(migration)).ok).toBe(true);
    expect((await call(migration)).ok).toBe(true);
    expect((await call({ ...migration, name: "002", sql: "" })).ok).toBe(true);
    expect(await ids()).toEqual(["001", "002"]);
    expect((await call({ kind: "exec", sql: "SELECT n FROM sample" })).ok).toBe(
      true,
    );
  });
  it("відкочує і часткове DDL, і збій запису журналу", async () => {
    const { call, ids } = await openHandler();
    expect(
      (
        await call({
          ...migration,
          sql: migration.sql + " SELECT * FROM absent;",
        })
      ).ok,
    ).toBe(false);
    expect(
      (await call({ ...migration, insertSql: "INSERT INTO absent VALUES (?)" }))
        .ok,
    ).toBe(false);
    expect(await ids()).toEqual([]);
    expect((await call(migration)).ok).toBe(true);
    expect(await ids()).toEqual(["001"]);
  });
});
