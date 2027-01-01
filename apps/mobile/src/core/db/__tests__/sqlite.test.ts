/**
 * Jest tests for `apps/mobile/src/core/db/sqlite.ts`.
 *
 * The module mocks `expo-sqlite` with a hand-rolled adapter backed by
 * `better-sqlite3` (an in-process SQLite engine that runs under Node).
 * The shim translates the synchronous methods that the
 * `drizzle-orm/expo-sqlite` driver actually invokes — `prepareSync`,
 * `runSync`, `executeSync`, `getAllSync`, `getFirstSync`,
 * `executeForRawResultSync`, `finalizeSync` — onto better-sqlite3's
 * own sync API. With the shim in place, the Drizzle client behaves
 * exactly like it would on a real device, so we can test:
 *
 *   - `initSqlite()` opens the underlying database exactly once even
 *     when several callers race the first init concurrently.
 *   - Round-trip insert / select on a real Drizzle schema works.
 *   - `withTransaction` rolls back when the inner work throws and
 *     re-raises the original error.
 */
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";
import { eq } from "drizzle-orm";
import { KV_STORE_CLIENT_MIGRATIONS } from "@sergeant/db-schema/sqlite";
import { MMKV } from "react-native-mmkv";
import * as storage from "../../../lib/storage";

// Variable name MUST start with `mock` so Jest's babel transform
// allows the `jest.mock` factory below to reference it (otherwise the
// hoisted factory rejects out-of-scope identifiers as a precaution
// against uninitialized mocks).
const mockOpenDatabaseAsync = jest.fn();

jest.mock("expo-sqlite", () => {
  return {
    __esModule: true,
    openDatabaseAsync: (name: string) => mockOpenDatabaseAsync(name),
  };
});

import {
  _resetSqliteForTests,
  DATABASE_NAME,
  getSqliteDb,
  getSqliteMigrationClient,
  initSqlite,
  withSqlitePullTransaction,
  withTransaction,
} from "../sqlite";
import {
  __resetKvStoreBootForTests,
  bootstrapMobileKvStore,
  getActiveSqliteKvStore,
} from "../kvStoreBoot";

/**
 * Tiny smoke schema used purely for the round-trip / rollback tests.
 * Lives inline in the test file because production code in PR #018
 * does not own any tables yet — table ownership lives in
 * `@sergeant/db-schema/sqlite/*` and per-feature migration PRs.
 */
const smokeNotes = sqliteTable("__smoke_notes", {
  id: integer().primaryKey({ autoIncrement: true }),
  body: text().notNull(),
});

/**
 * Build an `expo-sqlite`-shaped object backed by a fresh
 * better-sqlite3 in-memory database. Everything the
 * `drizzle-orm/expo-sqlite` driver calls is implemented; everything
 * else throws so test failures point at the missing shim instead of
 * silently passing through to better-sqlite3.
 */
function makeFakeExpoSqliteDb(db = new Database(":memory:")): {
  db: Database.Database;
  fake: Record<string, unknown>;
} {
  // The driver issues `begin` / `commit` / `rollback` (and savepoint
  // variants for nested transactions) as raw SQL through `runSync`.
  // better-sqlite3's `prepare(...).run()` is the equivalent.
  function runSync(
    source: string,
    params: unknown[] = [],
  ): { changes: number; lastInsertRowId: number } {
    const stmt = db.prepare(source);
    const info = stmt.run(...(params as never[]));
    return {
      changes: info.changes,
      lastInsertRowId: Number(info.lastInsertRowid),
    };
  }
  // Statements are returned by `prepareSync` and consumed by the
  // Drizzle session via `executeSync` / `executeForRawResultSync`.
  // We model the result as an object that exposes `getAllSync` /
  // `getFirstSync` so the driver's iteration patterns work.
  function prepareSync(source: string): Record<string, unknown> {
    let stmt = db.prepare(source);
    let lastResult: {
      changes: number;
      lastInsertRowId: number;
      rows: unknown[];
      rawRows: unknown[][];
    } | null = null;

    function execute(params: unknown[]): {
      changes: number;
      lastInsertRowId: number;
      getAllSync: () => unknown[];
      getFirstSync: () => unknown;
    } {
      // better-sqlite3 distinguishes statements that return rows vs.
      // statements that don't. `reader === true` means SELECT-shape
      // results; otherwise we use `run` and treat the result set as
      // empty so SELECT-vs-mutation paths don't cross-contaminate.
      if (stmt.reader) {
        const rows = stmt.all(...(params as never[]));
        const rawRows = rows.map((row) => Object.values(row as object));
        lastResult = {
          changes: 0,
          lastInsertRowId: 0,
          rows,
          rawRows,
        };
      } else {
        const info = stmt.run(...(params as never[]));
        lastResult = {
          changes: info.changes,
          lastInsertRowId: Number(info.lastInsertRowid),
          rows: [],
          rawRows: [],
        };
      }
      return {
        changes: lastResult.changes,
        lastInsertRowId: lastResult.lastInsertRowId,
        getAllSync: () => lastResult?.rows ?? [],
        getFirstSync: () => lastResult?.rows[0] ?? null,
      };
    }

    return {
      executeSync(params: unknown[] = []): unknown {
        return execute(params);
      },
      executeForRawResultSync(params: unknown[] = []): unknown {
        const result = execute(params);
        return {
          ...result,
          getAllSync: () => lastResult?.rawRows ?? [],
        };
      },
      finalizeSync(): void {
        // better-sqlite3 statements are GC-managed. The `stmt`
        // reference is dropped here so callers cannot reuse it after
        // finalization, mirroring expo-sqlite's contract.
        stmt = null as unknown as Database.Statement;
      },
    };
  }

  const fake: Record<string, unknown> = {
    runSync,
    prepareSync,
    runAsync: async (source: string, params: unknown[]): Promise<unknown> =>
      runSync(source, params),
    execAsync: async (source: string): Promise<void> => {
      db.exec(source);
    },
    getAllAsync: async (
      source: string,
      params: unknown[],
    ): Promise<unknown[]> => db.prepare(source).all(...params),
    execSync: (source: string): void => {
      db.exec(source);
    },
    closeSync: (): void => {
      db.close();
    },
  };
  return { db, fake };
}

beforeEach(() => {
  _resetSqliteForTests();
  mockOpenDatabaseAsync.mockReset();
  __resetKvStoreBootForTests();
});

it("синхронний доступ до SQLite дозволений після завершення ініціалізації", async () => {
  const { db, fake } = makeFakeExpoSqliteDb();
  mockOpenDatabaseAsync.mockResolvedValue(fake);
  try {
    expect(() => getSqliteDb()).toThrow("called before initSqlite()");
    const opened = await initSqlite();
    expect(getSqliteDb()).toBe(opened);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
  } finally {
    db.close();
  }
});

it("надсилає SQL pull-сторінки через хендл транзакції Expo", async () => {
  const primary = makeFakeExpoSqliteDb();
  const transaction = makeFakeExpoSqliteDb();
  const withExclusiveTransactionAsync = jest.fn(
    async (apply: (handle: typeof transaction.fake) => Promise<void>) =>
      apply(transaction.fake),
  );
  mockOpenDatabaseAsync.mockResolvedValue({
    ...primary.fake,
    withExclusiveTransactionAsync,
  });
  try {
    await withSqlitePullTransaction(async (client) => {
      await client.exec("CREATE TABLE test_pull (value TEXT)");
      await client.run("INSERT INTO test_pull VALUES (?)", ["written"]);
    });
    expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
    expect(transaction.db.prepare("SELECT value FROM test_pull").all()).toEqual(
      [{ value: "written" }],
    );
    expect(
      primary.db
        .prepare("SELECT name FROM sqlite_master WHERE name = ?")
        .get("test_pull"),
    ).toBeUndefined();
  } finally {
    primary.db.close();
    transaction.db.close();
  }
});

it.each([false, true])(
  "локальні записи чекають завершення pull (відкат: %p)",
  async (rollBack) => {
    const dir = mkdtempSync(join(tmpdir(), "sergeant-sqlite-pull-"));
    const path = join(dir, "pull.sqlite");
    const primary = makeFakeExpoSqliteDb(new Database(path, { timeout: 0 }));
    const transaction = makeFakeExpoSqliteDb(
      new Database(path, { timeout: 0 }),
    );
    const failure = new Error("pull interrupted");
    let pageWritten!: () => void;
    const pageStarted = new Promise<void>((resolve) => {
      pageWritten = resolve;
    });
    let finishPage!: () => void;
    const pageCanFinish = new Promise<void>((resolve) => {
      finishPage = resolve;
    });

    mockOpenDatabaseAsync.mockResolvedValue({
      ...primary.fake,
      withExclusiveTransactionAsync: async (
        apply: (handle: typeof transaction.fake) => Promise<void>,
      ) => {
        transaction.db.exec("BEGIN");
        try {
          await apply(transaction.fake);
          transaction.db.exec("COMMIT");
        } catch (error) {
          transaction.db.exec("ROLLBACK");
          throw error;
        }
      },
    });

    try {
      const client = await getSqliteMigrationClient();
      await client.exec("CREATE TABLE notes (value TEXT NOT NULL)");
      const remote = withSqlitePullTransaction(async (tx) => {
        await tx.run("INSERT INTO notes VALUES (?)", ["remote"]);
        pageWritten();
        await pageCanFinish;
        if (rollBack) throw failure;
      }).then(
        () => null,
        (error: unknown) => error,
      );
      await pageStarted;

      const local = Promise.allSettled([
        client.run("INSERT INTO notes VALUES (?)", ["local"]),
        client.all("INSERT INTO notes VALUES (?) RETURNING value", ["outbox"]),
      ]);
      const early = jest.fn();
      void local.then(early);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const completedDuringPull = early.mock.calls.length;
      finishPage();

      expect(await remote).toBe(rollBack ? failure : null);
      expect(await local).toEqual([
        { status: "fulfilled", value: undefined },
        { status: "fulfilled", value: [{ value: "outbox" }] },
      ]);
      expect(completedDuringPull).toBe(0);
      expect(
        primary.db
          .prepare("SELECT value FROM notes ORDER BY rowid")
          .pluck()
          .all(),
      ).toEqual(rollBack ? ["local", "outbox"] : ["remote", "local", "outbox"]);
    } finally {
      finishPage();
      primary.db.close();
      transaction.db.close();
      rmSync(path);
      rmdirSync(dir);
    }
  },
);

it("ділить raw-клієнт між міграторами одного SQLite-хендла", async () => {
  const first = makeFakeExpoSqliteDb();
  const second = makeFakeExpoSqliteDb();
  mockOpenDatabaseAsync
    .mockResolvedValueOnce(first.fake)
    .mockResolvedValueOnce(second.fake);

  try {
    const [left, right] = await Promise.all([
      getSqliteMigrationClient(),
      getSqliteMigrationClient(),
    ]);
    expect(left).toBe(right);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);

    _resetSqliteForTests();
    await expect(getSqliteMigrationClient()).resolves.not.toBe(left);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2);
  } finally {
    first.db.close();
    second.db.close();
  }
});

describe("bootstrapMobileKvStore — імпорт MMKV", () => {
  it.each([false, true])(
    "зберігає зміну й видалення налаштувань після pull (відкат: %p)",
    async (rollBack) => {
      const dir = mkdtempSync(join(tmpdir(), "sergeant-kv-pull-"));
      const path = join(dir, "settings.sqlite");
      const primary = makeFakeExpoSqliteDb(new Database(path, { timeout: 0 }));
      const transaction = makeFakeExpoSqliteDb(
        new Database(path, { timeout: 0 }),
      );
      const failure = new Error("pull interrupted");

      let pageWritten!: () => void;
      const pageStarted = new Promise<void>((resolve) => {
        pageWritten = resolve;
      });
      let finishPage!: () => void;
      const pageCanFinish = new Promise<void>((resolve) => {
        finishPage = resolve;
      });
      mockOpenDatabaseAsync.mockResolvedValue({
        ...primary.fake,
        withExclusiveTransactionAsync: async (
          apply: (handle: typeof transaction.fake) => Promise<void>,
        ) => {
          transaction.db.exec("BEGIN");
          try {
            await apply(transaction.fake);
            transaction.db.exec("COMMIT");
          } catch (error) {
            transaction.db.exec("ROLLBACK");
            throw error;
          }
        },
      });

      try {
        const { sqlite } = await bootstrapMobileKvStore({ mmkv: null });
        if (!sqlite) throw new Error("SQLite KV store failed to load");
        await sqlite.upsert({ key: "removed", value: "old", updatedAt: 100 });
        primary.db.exec("CREATE TABLE incoming (value TEXT NOT NULL)");
        const pull = withSqlitePullTransaction(async (tx) => {
          await tx.run("INSERT INTO incoming VALUES (?)", ["remote"]);
          pageWritten();
          await pageCanFinish;
          if (rollBack) throw failure;
        }).then(
          () => null,
          (error: unknown) => error,
        );

        await pageStarted;
        const writes = Promise.allSettled([
          sqlite.upsert({ key: "kept", value: "new", updatedAt: 200 }),
          sqlite.remove("removed"),
        ]);
        await new Promise<void>((resolve) => setImmediate(resolve));
        finishPage();
        expect(await pull).toBe(rollBack ? failure : null);

        expect(await writes).toEqual([
          { status: "fulfilled", value: undefined },
          { status: "fulfilled", value: undefined },
        ]);
        expect(
          primary.db.prepare("SELECT key, value FROM kv_store").all(),
        ).toEqual([{ key: "kept", value: "new" }]);
      } finally {
        finishPage();
        primary.db.close();
        transaction.db.close();
        rmSync(path);
        rmdirSync(dir);
      }
    },
  );

  it.each([new Error("open failed"), "open failed"])(
    "повідомляє про відмову відкриття без переданого обробника (%s)",
    async (error) => {
      mockOpenDatabaseAsync.mockRejectedValueOnce(error);
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      try {
        expect(await bootstrapMobileKvStore()).toMatchObject({ loaded: false });
        expect(getActiveSqliteKvStore()).toBeNull();
        expect(warn).toHaveBeenCalledWith(
          "[kvStoreBoot:mobile] sqlite-init failed",
          error,
        );
      } finally {
        warn.mockRestore();
      }
    },
  );

  it("відкриває SQLite без маркера, якщо джерело MMKV недоступне", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    mockOpenDatabaseAsync.mockResolvedValue(fake);
    db.exec(KV_STORE_CLIENT_MIGRATIONS.map(({ sql }) => sql).join("\n"));
    db.exec(
      "INSERT INTO kv_store (key, value) VALUES ('sqlite-only', 'existing')",
    );
    const getMmkv = jest
      .spyOn(storage, "_getMMKVInstance")
      .mockImplementation(() => {
        throw new Error("MMKV unavailable");
      });
    try {
      const result = await bootstrapMobileKvStore();
      expect(result.loaded).toBe(true);
      expect(getActiveSqliteKvStore()?.getString("sqlite-only")).toBe(
        "existing",
      );
      expect(result.boot.warmCache.has("kv_store_mmkv_migrated_v1")).toBe(
        false,
      );
      expect(getMmkv).toHaveBeenCalledTimes(1);
    } finally {
      getMmkv.mockRestore();
      __resetKvStoreBootForTests();
      db.close();
    }
  });

  it("імпортує активний MMKV і повідомляє про асинхронну відмову SQLite", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    mockOpenDatabaseAsync.mockResolvedValue(fake);
    const original = storage._getMMKVInstance();
    const mmkv = new MMKV({ id: "kv-store-boot-live-source" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mmkv.set("first", "from MMKV");
      mmkv.set("kv_store_mmkv_migrated_v1", "old marker in mirror");
      storage._setMMKVInstance(mmkv);
      const now = () => Date.parse("2026-12-31T10:00:00.000Z");
      const { sqlite, boot } = await bootstrapMobileKvStore({ now });
      expect(boot.warmCache.get("first")).toBe("from MMKV");
      expect(boot.warmCache.get("kv_store_mmkv_migrated_v1")).toBe(
        "2026-12-31T10:00:00.000Z",
      );

      await sqlite?.upsert({
        key: "runtime",
        value: "persisted",
        updatedAt: now(),
      });
      const readValue = db
        .prepare("SELECT value FROM kv_store WHERE key = ?")
        .pluck();
      expect(readValue.get("runtime")).toBe("persisted");
      await sqlite?.remove("runtime");
      expect(readValue.get("runtime")).toBeUndefined();

      db.exec(`
        CREATE TRIGGER reject_runtime_write BEFORE INSERT ON kv_store
        WHEN NEW.key = 'blocked'
        BEGIN SELECT RAISE(ABORT, 'write-back failed'); END;
      `);
      const store = getActiveSqliteKvStore();
      if (!store) throw new Error("expected active SQLite store");
      const reported = new Promise<void>((resolve) => {
        warn.mockImplementationOnce(() => resolve());
      });
      store.setString("blocked", "cache value");
      await reported;
      expect(warn).toHaveBeenCalledWith(
        '[kvStoreBoot:mobile] sqlite upsert for "blocked" failed',
        expect.objectContaining({
          message: expect.stringContaining("write-back failed"),
        }),
      );
      expect(store.getString("blocked")).toBe("cache value");
      expect(readValue.get("blocked")).toBeUndefined();

      const client = await initSqlite();
      const insert = jest.spyOn(client, "insert").mockImplementationOnce(() => {
        throw "native write rejected";
      });
      try {
        const reportedString = new Promise<void>((resolve) => {
          warn.mockImplementationOnce(() => resolve());
        });
        store.setString("native-error", "cache only");
        await reportedString;
        expect(warn).toHaveBeenLastCalledWith(
          '[kvStoreBoot:mobile] sqlite upsert for "native-error" failed',
          "native write rejected",
        );
        expect(readValue.get("native-error")).toBeUndefined();
      } finally {
        insert.mockRestore();
      }
    } finally {
      warn.mockRestore();
      storage._setMMKVInstance(original);
      __resetKvStoreBootForTests();
      db.close();
    }
  });

  it.each([
    "sqlite-init",
    "sqlite-migration-client",
    "kv-store-migration",
    "kv-store-scan",
  ])(
    "повертає резервний режим при збої %s і дозволяє повтор",
    async (stage) => {
      const { db, fake } = makeFakeExpoSqliteDb();
      mockOpenDatabaseAsync.mockResolvedValue(fake);
      const getDb = jest.fn(initSqlite);
      const getMigrationClient = jest.fn(getSqliteMigrationClient);
      const onError = jest.fn();
      const error = new Error("temporarily unavailable");
      try {
        if (stage === "sqlite-init") getDb.mockRejectedValueOnce(error);
        if (stage === "sqlite-migration-client") {
          getMigrationClient.mockRejectedValueOnce(error);
        }
        if (stage === "kv-store-migration") {
          getMigrationClient.mockImplementationOnce(async () => ({
            ...(await getSqliteMigrationClient()),
            exec() {
              throw error;
            },
          }));
        }
        if (stage === "kv-store-scan") {
          const sqlite = await initSqlite();
          jest.spyOn(sqlite, "select").mockImplementationOnce(() => {
            throw error;
          });
        }

        const options = { getDb, getMigrationClient, onError, mmkv: null };
        expect(await bootstrapMobileKvStore(options)).toMatchObject({
          loaded: false,
          sqlite: null,
        });
        expect(getActiveSqliteKvStore()).toBeNull();
        expect(onError.mock.calls).toEqual([[stage, error]]);
        const recovered = await bootstrapMobileKvStore(options);
        expect(recovered.loaded).toBe(true);
        expect(await bootstrapMobileKvStore(options)).toEqual(recovered);
        expect(getDb).toHaveBeenCalledTimes(2);
      } finally {
        jest.restoreAllMocks();
        __resetKvStoreBootForTests();
        db.close();
      }
    },
  );

  it("об'єднує одночасні запуски в одну ініціалізацію сховища", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    mockOpenDatabaseAsync.mockResolvedValue(fake);
    const getDb = jest.fn(initSqlite);
    const onError = jest.fn();
    try {
      const options = { getDb, onError, mmkv: null };
      const [first, second] = await Promise.all([
        bootstrapMobileKvStore(options),
        bootstrapMobileKvStore(options),
      ]);
      expect(getDb).toHaveBeenCalledTimes(1);
      expect(first.loaded).toBe(true);
      expect(second.sqlite).toBe(first.sqlite);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      __resetKvStoreBootForTests();
      db.close();
    }
  });

  it.each(["second", "kv_store_mmkv_migrated_v1"])(
    "лишає MMKV активним і повторює весь імпорт після збою запису %s",
    async (failureKey) => {
      const { db, fake } = makeFakeExpoSqliteDb();
      mockOpenDatabaseAsync.mockResolvedValue(fake);
      try {
        db.exec(KV_STORE_CLIENT_MIGRATIONS.map(({ sql }) => sql).join("\n"));
        db.exec(`
          CREATE TABLE failing_kv_key (key TEXT);
          CREATE TRIGGER reject_kv_insert BEFORE INSERT ON kv_store
          WHEN NEW.key = (SELECT key FROM failing_kv_key)
          BEGIN SELECT RAISE(ABORT, 'injected key write failure'); END;
          INSERT INTO kv_store (key, value) VALUES ('sqlite-only', 'existing');
        `);
        db.prepare("INSERT INTO failing_kv_key (key) VALUES (?)").run(
          failureKey,
        );

        const values = new Map([
          ["first", "before fallback"],
          ["second", "second value"],
        ]);
        const onError = jest.fn();
        const options = {
          mmkv: {
            getAllKeys: () => [...values.keys(), "missing-value"],
            getString: (key: string) => values.get(key),
          },
          onError,
        };

        const failure = await bootstrapMobileKvStore(options);
        expect(failure).toMatchObject({ loaded: false, sqlite: null });
        expect(failure.boot.loaded).toBe(false);
        expect(getActiveSqliteKvStore()).toBeNull();
        expect(onError).toHaveBeenCalledWith(
          "mmkv-migration",
          expect.objectContaining({
            message: expect.stringContaining("injected key write failure"),
          }),
        );
        expect(db.prepare("SELECT key, value FROM kv_store").all()).toEqual([
          { key: "sqlite-only", value: "existing" },
        ]);

        // Користувач змінив значення в MMKV, поки SQLite був недоступний.
        values.set("first", "updated during fallback");
        db.exec("DROP TRIGGER reject_kv_insert");
        const recovered = await bootstrapMobileKvStore(options);
        expect(recovered.loaded).toBe(true);
        expect(getActiveSqliteKvStore()?.getString("first")).toBe(
          "updated during fallback",
        );
        expect(getActiveSqliteKvStore()?.getString("second")).toBe(
          "second value",
        );
        expect(getActiveSqliteKvStore()?.getString("sqlite-only")).toBe(
          "existing",
        );
        expect(
          db
            .prepare("SELECT value FROM kv_store WHERE key = ?")
            .pluck()
            .get("second"),
        ).toBe("second value");
        expect(recovered.boot.warmCache.has("kv_store_mmkv_migrated_v1")).toBe(
          true,
        );
        expect(recovered.boot.warmCache.has("missing-value")).toBe(false);

        __resetKvStoreBootForTests();
        values.set("first", "outdated mirror");
        await bootstrapMobileKvStore(options);
        expect(getActiveSqliteKvStore()?.getString("first")).toBe(
          "updated during fallback",
        );
        expect(onError).toHaveBeenCalledTimes(1);
      } finally {
        __resetKvStoreBootForTests();
        db.close();
      }
    },
  );
});

describe("initSqlite — concurrent dedup", () => {
  it("opens the underlying database exactly once across concurrent callers", async () => {
    const { fake } = makeFakeExpoSqliteDb();
    // Resolve on the next macrotask so multiple concurrent callers
    // genuinely race the in-flight promise instead of all reading
    // the cached instance from the very first await.
    mockOpenDatabaseAsync.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(fake), 0)),
    );

    const [a, b, c, d] = await Promise.all([
      initSqlite(),
      initSqlite(),
      initSqlite(),
      initSqlite(),
    ]);

    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledWith(DATABASE_NAME);
    // Same Drizzle client instance handed back to every caller.
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(c).toBe(d);
  });

  it("returns the cached client on subsequent calls without reopening", async () => {
    const { fake } = makeFakeExpoSqliteDb();
    mockOpenDatabaseAsync.mockResolvedValue(fake);

    const first = await initSqlite();
    const second = await initSqlite();
    const third = await initSqlite();

    expect(first).toBe(second);
    expect(second).toBe(third);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
  });

  it("clears the in-flight promise on open failure so retries can succeed", async () => {
    const { fake } = makeFakeExpoSqliteDb();
    mockOpenDatabaseAsync
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(fake);

    await expect(initSqlite()).rejects.toThrow("disk full");
    const recovered = await initSqlite();

    expect(recovered).toBeDefined();
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2);
  });
});

describe("Drizzle round-trip — insert + select", () => {
  it("persists a row through the typed Drizzle client and reads it back", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    db.exec(
      "CREATE TABLE __smoke_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)",
    );
    mockOpenDatabaseAsync.mockResolvedValue(fake);

    const client = await initSqlite();
    client.insert(smokeNotes).values({ body: "hello" }).run();
    client.insert(smokeNotes).values({ body: "world" }).run();

    const rows = client
      .select()
      .from(smokeNotes)
      .all()
      .map((r) => r.body);

    expect(rows).toEqual(["hello", "world"]);
  });
});

describe("withTransaction — rollback on thrown error", () => {
  it("rolls back inserts when the inner work throws and re-raises", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    db.exec(
      "CREATE TABLE __smoke_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)",
    );
    mockOpenDatabaseAsync.mockResolvedValue(fake);

    const client = await initSqlite();
    client.insert(smokeNotes).values({ body: "before-tx" }).run();

    const boom = new Error("boom");
    await expect(
      withTransaction((tx) => {
        tx.insert(smokeNotes).values({ body: "inside-tx" }).run();
        throw boom;
      }),
    ).rejects.toBe(boom);

    const remaining = client
      .select()
      .from(smokeNotes)
      .all()
      .map((r) => r.body);
    expect(remaining).toEqual(["before-tx"]);
  });

  it("commits when the inner work returns normally and yields its return value", async () => {
    const { db, fake } = makeFakeExpoSqliteDb();
    db.exec(
      "CREATE TABLE __smoke_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)",
    );
    mockOpenDatabaseAsync.mockResolvedValue(fake);

    const client = await initSqlite();

    const inserted = await withTransaction((tx) => {
      tx.insert(smokeNotes).values({ body: "committed" }).run();
      return tx
        .select()
        .from(smokeNotes)
        .where(eq(smokeNotes.body, "committed"))
        .all();
    });

    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.body).toBe("committed");

    const persisted = client
      .select()
      .from(smokeNotes)
      .all()
      .map((r) => r.body);
    expect(persisted).toEqual(["committed"]);
  });
});
