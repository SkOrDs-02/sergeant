/** Status: Active. Дати відміток у мобільній резервній копії Рутини. */
import Database from "better-sqlite3";
import { defaultRoutineState } from "@sergeant/routine-domain";

import { migrateRoutine, type SqliteMigrationClient } from "../clientMigrate";
import {
  ROUTINE_BACKUP_KIND,
  applyRoutineBackupPayload,
  buildRoutineBackupPayload,
} from "../routineBackup";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "../sqliteReader";
import {
  dualWriteRoutineState,
  registerRoutineDualWriteContext,
} from "../sqliteWriter";

jest.mock("@/core/syncEngine/fireSyncOutboxUpsert", () => ({
  fireSyncOutboxUpsert: jest.fn(),
}));

const userId = "routine-fixture-user";
const initialDay = "2026-05-04";
const habit = { id: "h-water", name: "Вода", recurrence: "daily" } as const;
const resolveClient = jest.fn<Promise<SqliteMigrationClient>, []>();
let db: ReturnType<typeof Database>;
let unregister: () => void;

beforeEach(async () => {
  db = new Database(":memory:");
  const client: SqliteMigrationClient = {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params = []) {
      db.prepare(sql).run(...params);
    },
    all<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ) {
      return db.prepare(sql).all(...params) as T[];
    },
  };
  await migrateRoutine(client);
  resolveClient.mockReset().mockResolvedValue(client);
  let writeAt = Date.parse("2026-05-04T10:00:00.000Z");
  unregister = registerRoutineDualWriteContext({
    getUserId: () => userId,
    getMigrationClient: resolveClient,
    getNow: () => new Date(writeAt++).toISOString(),
  });
  const empty = defaultRoutineState();
  const seed = await dualWriteRoutineState(empty, {
    ...empty,
    habits: [habit],
    habitOrder: [habit.id],
    completions: { [habit.id]: [initialDay] },
  });
  expect(seed).toMatchObject({ status: "applied", result: { errored: 0 } });
  await refreshSqliteRoutineState(client, userId);
  await refreshSqliteCompletions(client, userId);
  resolveClient.mockClear();
});

afterEach(async () => {
  // Запис SQLite запускається через microtasks після синхронного відновлення.
  await new Promise<void>((resolve) => setImmediate(resolve));
  unregister?.();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  db?.close();
});

function activeCompletions() {
  return db
    .prepare(
      "SELECT id FROM routine_entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
    )
    .pluck()
    .all(userId);
}

async function restore(data: unknown) {
  await applyRoutineBackupPayload({ kind: ROUTINE_BACKUP_KIND, data });
}

it("відхиляє змішаний список відміток із неможливим днем до запису", async () => {
  const before = buildRoutineBackupPayload().data;
  await expect(
    restore({
      habits: [{ ...habit, name: "Імпортована звичка" }],
      completions: { [habit.id]: ["2026-05-05", "2026-02-31"] },
    }),
  ).rejects.toThrow("Пошкоджено журнал відміток у резервній копії Рутини.");

  expect(resolveClient).not.toHaveBeenCalled();
  expect(buildRoutineBackupPayload().data).toEqual(before);
  expect(activeCompletions()).toEqual([`${habit.id}:${initialDay}`]);
});

it("імпортує старі часові мітки звички й прибирає дублікати валідних днів", async () => {
  const legacy = {
    ...habit,
    id: "h-legacy",
    startDate: "2024-02-28T08:00:00.000Z",
    endDate: "2024-03-10T18:00:00.000Z",
    createdAt: "2024-02-28T08:00:00.000Z",
  };
  await restore({
    habits: [legacy],
    completions: { [legacy.id]: ["2024-03-01", "2024-02-29", "2024-02-29"] },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  const recovered = buildRoutineBackupPayload().data;
  expect(recovered.habits).toMatchObject([
    {
      id: legacy.id,
      createdAt: legacy.createdAt,
      startDate: "2024-02-28",
      endDate: "2024-03-10",
    },
  ]);
  expect(activeCompletions()).toEqual([
    "h-legacy:2024-02-29",
    "h-legacy:2024-03-01",
  ]);
});
