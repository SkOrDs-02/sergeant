// @vitest-environment jsdom
// Status: Active

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  inProcessWorkerKinds,
  installInProcessSqliteWorker,
  uninstallInProcessSqliteWorker,
} from "../db/__tests__/inProcessSqliteWorker";
import {
  __resetSqliteDbForTests,
  getSqliteDb,
  type SqliteDbHandle,
} from "../db/sqlite";
import { supportsAtomicBatch, type SqliteBatchClient } from "../db/sqliteBatch";
import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import { setOutboxEnqueueNudge } from "./outboxNudge";
import { ensureOutboxSchema } from "./outboxSchema";
import {
  createStagedWriteClient,
  noteStagedRow,
  stagedRowIds,
} from "./stagedWriteClient";

const userId = "qa-staged-write";
const clientTs = "2026-11-29T10:00:00.000Z";
const outboxInput = {
  userId,
  table: "routine_habits",
  op: "insert" as const,
  row: { id: "habit-1", user_id: userId, name: "Вода", updated_at: clientTs },
  clientTs,
  idempotencyKey: "00000000-0000-4000-8000-000000000001",
};
const insertHabit =
  "INSERT INTO routine_habits (id, user_id, name, updated_at) VALUES (?, ?, ?, ?)";
const habitValues = ["habit-1", userId, "Вода", clientTs];
const readHabits = "SELECT id, user_id, name FROM routine_habits";
const readOutbox = "SELECT user_id, table_name, op FROM sync_op_outbox";

describe("createStagedWriteClient", () => {
  let handle: SqliteDbHandle | undefined;
  let target: SqliteBatchClient;
  const nudge = vi.fn();

  beforeEach(async () => {
    installInProcessSqliteWorker();
    handle = await getSqliteDb();
    const client = handle.migrationClient();
    if (!supportsAtomicBatch(client)) throw new Error("SQLite batch required");
    target = client;
    await ensureOutboxSchema(target);
    nudge.mockClear();
    setOutboxEnqueueNudge(nudge);
    inProcessWorkerKinds.length = 0;
  });

  afterEach(async () => {
    setOutboxEnqueueNudge(null);
    await handle?.close();
    handle = undefined;
    __resetSqliteDbForTests();
    uninstallInProcessSqliteWorker();
  });

  it("записує рядок і одну операцію черги одним пакетом перед сповіщенням", async () => {
    const staged = createStagedWriteClient(target);
    await staged.run(insertHabit, habitValues);
    const first = await enqueueOutboxUpsert(staged, outboxInput);
    const duplicate = await enqueueOutboxUpsert(staged, {
      ...outboxInput,
      idempotencyKey: "00000000-0000-4000-8000-000000000002",
    });
    expect(first).toMatchObject({ id: null, inserted: true });
    expect(duplicate).toMatchObject({ id: null, inserted: false });
    expect(staged.size).toBe(2);
    expect(await staged.all(readHabits)).toEqual([]);
    expect(await target.all(readOutbox)).toEqual([]);
    expect(nudge).not.toHaveBeenCalled();

    await staged.commit();

    expect(await target.all(readHabits)).toEqual([
      { id: "habit-1", user_id: userId, name: "Вода" },
    ]);
    expect(await target.all(readOutbox)).toEqual([
      { user_id: userId, table_name: "routine_habits", op: "insert" },
    ]);
    expect(
      inProcessWorkerKinds.filter((kind) => kind === "batch"),
    ).toHaveLength(1);
    expect(nudge).toHaveBeenCalledOnce();
    await expect(staged.commit()).rejects.toThrow("already committed");
    expect(() => staged.run(insertHabit, habitValues)).toThrow(
      "write after commit",
    );
  });

  it("відкочує і рядок, і чергу, коли останній запис порушує UNIQUE", async () => {
    const staged = createStagedWriteClient(target);
    await staged.run(insertHabit, habitValues);
    await enqueueOutboxUpsert(staged, outboxInput);
    await staged.run(insertHabit, habitValues);

    await expect(staged.commit()).rejects.toThrow(/UNIQUE constraint failed/i);
    expect(await target.all(readHabits)).toEqual([]);
    expect(await target.all(readOutbox)).toEqual([]);
    expect(nudge).not.toHaveBeenCalled();
  });

  it("блокує весь пакет після збою enqueue, навіть якщо викликач обробив помилку", async () => {
    const staged = createStagedWriteClient(target);
    await staged.run(insertHabit, habitValues);
    await enqueueOutboxUpsert(staged, outboxInput);
    const invalid = enqueueOutboxUpsert(staged, { ...outboxInput, userId: "" });
    await expect(invalid).rejects.toThrow("userId is required");
    staged.poison(new Error("пізніша помилка"));

    await expect(staged.commit()).rejects.toThrow("userId is required");
    expect(inProcessWorkerKinds).not.toContain("batch");
    expect(await target.all(readHabits)).toEqual([]);
    expect(await target.all(readOutbox)).toEqual([]);
    expect(nudge).not.toHaveBeenCalled();
  });

  it("блокує коміт, навіть якщо причина збою не містить значення", async () => {
    const staged = createStagedWriteClient(target);
    await staged.run(insertHabit, habitValues);
    staged.poison(undefined);

    await expect(staged.commit()).rejects.toThrow(
      "stagedWriteClient: poisoned",
    );
    expect(inProcessWorkerKinds).not.toContain("batch");
    expect(await target.all(readHabits)).toEqual([]);
  });

  it("зберігає множини перенесених рядків окремо для кожної таблиці", () => {
    const staged = createStagedWriteClient(target);
    noteStagedRow(target, "routine_habits", "direct");
    noteStagedRow(staged, "routine_habits", "habit-1");
    noteStagedRow(staged, "routine_habits", "habit-1");
    noteStagedRow(staged, "routine_habits", "habit-2");
    noteStagedRow(staged, "routine_tags", "tag-1");

    expect(stagedRowIds(target, "routine_habits")).toEqual(new Set());
    expect(stagedRowIds(staged, "routine_habits")).toEqual(
      new Set(["habit-1", "habit-2"]),
    );
    expect(stagedRowIds(staged, "routine_tags")).toEqual(new Set(["tag-1"]));
    expect(stagedRowIds(staged, "routine_categories")).toEqual(new Set());
  });

  it("пропускає порожній пакет і сповіщає writer лише за наявності операцій черги", async () => {
    const empty = createStagedWriteClient(target);
    expect(() => empty.exec("SELECT 1")).toThrow("exec is not supported");
    await empty.commit();
    expect(inProcessWorkerKinds).not.toContain("batch");

    const localOnly = createStagedWriteClient(target);
    await localOnly.run(insertHabit, habitValues);
    await localOnly.commit();
    expect(inProcessWorkerKinds).toContain("batch");
    expect(await target.all(readHabits)).toEqual([
      { id: "habit-1", user_id: userId, name: "Вода" },
    ]);
    expect(await target.all(readOutbox)).toEqual([]);
    expect(nudge).not.toHaveBeenCalled();
  });
});
