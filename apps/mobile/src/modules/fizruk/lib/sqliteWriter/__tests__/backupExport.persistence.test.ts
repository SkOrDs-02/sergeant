/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { MEASUREMENTS_STORAGE_KEY } from "@sergeant/fizruk-domain";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { migrateFizruk } from "../../clientMigrate";
import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
} from "../../fizrukBackup";
import {
  clearFizrukSqliteCache,
  refreshFizrukSqliteState,
} from "../../sqliteReader";
import { registerFizrukDualWriteContext } from "../index";

function sqliteClient(db: ReturnType<typeof Database>): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params ?? []));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      return db.prepare(sql).all(...(params ?? [])) as R[];
    },
  };
}

describe("експорт Фізрука після імпорту зі справжньою SQLite", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;
  let unregister: () => void;
  let currentUserId: string;
  const resolveClient = jest.fn<Promise<SqliteMigrationClient>, []>();
  const userId = "user-fizruk";
  const before = {
    id: "current",
    at: "2026-05-04T08:00:00.000Z",
    weightKg: 80,
  };
  const earlier = {
    id: "earlier",
    at: "2026-05-01T08:00:00.000Z",
    weightKg: 75,
  };
  const restored = { ...before, weightKg: 81.4 };
  const restoreAt = "2026-05-05T12:00:00.000Z";

  beforeEach(async () => {
    db = new Database(":memory:");
    client = sqliteClient(db);
    currentUserId = userId;
    resolveClient.mockReset().mockResolvedValue(client);
    unregister = registerFizrukDualWriteContext({
      getUserId: () => currentUserId,
      getMigrationClient: resolveClient,
      getNow: () => restoreAt,
      logger: jest.fn(),
    });
    await migrateFizruk(client);
    await migrateRoutine(client);
    const insert = db.prepare(
      `INSERT INTO fizruk_measurements (id, user_id, measured_at, weight_kg, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const measurement of [before, earlier]) {
      insert.run(
        measurement.id,
        userId,
        measurement.at,
        measurement.weightKg,
        measurement.at,
      );
    }
    await refreshFizrukSqliteState(client, userId);
  });

  afterEach(() => {
    unregister();
    clearFizrukSqliteCache();
    db.close();
  });

  function restoreMeasurements(...entries: (typeof before)[]): Promise<void> {
    return applyFizrukFullBackupPayload({
      kind: "fizruk-full-backup",
      schemaVersion: 1,
      data: { [MEASUREMENTS_STORAGE_KEY]: JSON.stringify(entries) },
    });
  }

  function buildMeasurements(): unknown {
    return JSON.parse(
      buildFizrukFullBackupPayload().data[MEASUREMENTS_STORAGE_KEY] ?? "null",
    );
  }

  function expectRestoredSqliteMeasurements(): void {
    expect(
      db
        .prepare(
          `SELECT id, weight_kg FROM fizruk_measurements
          WHERE user_id = ? AND deleted_at IS NULL
          ORDER BY measured_at DESC`,
        )
        .all(userId),
    ).toEqual([
      { id: restored.id, weight_kg: restored.weightKg },
      { id: earlier.id, weight_kg: earlier.weightKg },
    ]);
  }

  it("експортує записані виміри відразу після відновлення Фізрука", async () => {
    expect(buildMeasurements()).toEqual([
      expect.objectContaining(before),
      expect.objectContaining(earlier),
    ]);
    await restoreMeasurements(restored);

    expectRestoredSqliteMeasurements();
    expect(buildMeasurements()).toEqual([
      expect.objectContaining(restored),
      expect.objectContaining(earlier),
    ]);
  });

  it("повертає помилку часткового імпорту і експортує підтверджені виміри", async () => {
    db.exec(`
      CREATE TRIGGER reject_measurement BEFORE INSERT ON fizruk_measurements
      WHEN NEW.id = 'reject-from-backup'
      BEGIN SELECT RAISE(ABORT, 'test: SQLite write failed'); END;
    `);
    await expect(
      restoreMeasurements(restored, { ...before, id: "reject-from-backup" }),
    ).rejects.toThrow("Не вдалося зберегти дані Фізрука.");

    expectRestoredSqliteMeasurements();
    expect(buildMeasurements()).toEqual([
      expect.objectContaining(restored),
      expect.objectContaining(earlier),
    ]);
  });

  function onReadback(hook: () => void): void {
    let written = false;
    resolveClient.mockResolvedValueOnce({
      ...client,
      async run(sql, params) {
        await client.run(sql, params);
        if (sql.includes("INSERT INTO fizruk_measurements")) written = true;
      },
      all<R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ) {
        if (written && sql.includes("ORDER BY measured_at DESC")) hook();
        return client.all<R>(sql, params);
      },
    });
  }

  it("блокує експорт, якщо не можна перечитати виміри після запису", async () => {
    onReadback(() => {
      throw new Error("test: SQLite read after write failed");
    });
    await expect(restoreMeasurements(restored)).rejects.toThrow();
    expectRestoredSqliteMeasurements();
    expect(buildFizrukFullBackupPayload).toThrow();

    await refreshFizrukSqliteState(client, userId);
    expect(buildMeasurements()).toEqual([
      expect.objectContaining(restored),
      expect.objectContaining(earlier),
    ]);
  });

  it("не публікує для нового профілю знімок, отриманий для попереднього", async () => {
    onReadback(() => {
      currentUserId = "another-profile";
    });
    await expect(restoreMeasurements(restored)).rejects.toThrow();
    expectRestoredSqliteMeasurements();
    expect(buildFizrukFullBackupPayload).toThrow();

    await refreshFizrukSqliteState(client, currentUserId);
    expect(buildMeasurements()).toEqual([]);
  });
});
