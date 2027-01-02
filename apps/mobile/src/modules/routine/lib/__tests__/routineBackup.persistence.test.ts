/** Status: Active */
import Database from "better-sqlite3";
import {
  defaultRoutineState,
  habitSkipKey,
  type Habit,
} from "@sergeant/routine-domain";

import { migrateRoutine, type SqliteMigrationClient } from "../clientMigrate";
import {
  ROUTINE_BACKUP_KIND,
  applyRoutineBackupPayload,
  buildRoutineBackupPayload,
} from "../routineBackup";
import { loadRoutineState } from "../routineStore";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "../sqliteReader";
import {
  applyRoutineDualWriteOps,
  diffRoutineDualWriteOps,
  registerRoutineDualWriteContext,
} from "../sqliteWriter";

jest.mock("@/core/syncEngine/fireSyncOutboxUpsert", () => ({
  fireSyncOutboxUpsert: jest.fn(),
}));

const userId = "user-routine";
const seedAt = "2026-05-04T12:00:00.000Z";
const restoreAt = "2026-05-05T12:00:00.000Z";
const habit: Habit = {
  id: "h-water",
  name: "Випити воду",
  emoji: "💧",
  recurrence: "daily",
  tagIds: [],
  categoryId: null,
  createdAt: "2026-05-01T00:00:00.000Z",
};
const completions = { [habit.id]: ["2026-05-04"] };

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

async function restore(data: unknown): Promise<void> {
  await applyRoutineBackupPayload({ kind: ROUTINE_BACKUP_KIND, data });
}

describe("імпорт резервної копії Рутини зі збереженим станом", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;
  let teardown: () => void;
  let writeAt: string;
  const resolveClient = jest.fn<Promise<SqliteMigrationClient>, []>();

  beforeEach(async () => {
    db = new Database(":memory:");
    client = sqliteClient(db);
    await migrateRoutine(client);
    const baseline = defaultRoutineState();
    const saved = {
      ...baseline,
      habits: [habit],
      habitOrder: [habit.id],
      completions,
      prefs: { ...baseline.prefs, routineRemindersEnabled: true },
    };
    const result = await applyRoutineDualWriteOps(
      client,
      diffRoutineDualWriteOps(baseline, saved),
      { userId, clientTs: seedAt },
    );
    expect(result.errored).toBe(0);
    await refreshSqliteCompletions(client, userId);
    await refreshSqliteRoutineState(client, userId);
    resolveClient.mockReset().mockResolvedValue(client);
    writeAt = restoreAt;
    teardown = registerRoutineDualWriteContext({
      getUserId: () => userId,
      getMigrationClient: resolveClient,
      getNow: () => writeAt,
      logger: jest.fn(),
    });
  });

  afterEach(async () => {
    // Чекаємо локальні microtasks, щоб red не закрив DB під фоновим старим записом.
    await new Promise<void>((resolve) => setImmediate(resolve));
    teardown();
    clearSqliteRoutineStateCache();
    clearSqliteCompletionsCache();
    db.close();
  });

  function activeHabitIds(): unknown[] {
    return db
      .prepare(
        "SELECT id FROM routine_habits WHERE deleted_at IS NULL ORDER BY id",
      )
      .pluck()
      .all();
  }

  it.each([
    { label: "масив у корені", data: [] },
    { label: "обʼєкт замість списку звичок", data: { habits: {} } },
    {
      label: "рядок замість списку відміток",
      data: { habits: [habit], completions: { [habit.id]: "2026-05-04" } },
    },
  ])("відхиляє $label до зміни кешу й SQLite", async ({ data }) => {
    const before = loadRoutineState();
    await expect(restore(data)).rejects.toThrow();
    expect(loadRoutineState()).toEqual(before);
    expect(activeHabitIds()).toEqual([habit.id]);
    expect(resolveClient).not.toHaveBeenCalled();
  });

  it("відхиляє змішаний список відміток із неможливим днем до запису", async () => {
    const before = loadRoutineState();
    await expect(
      restore({
        habits: [{ ...habit, name: "Імпортована звичка" }],
        completions: { [habit.id]: ["2026-05-05", "2026-02-31"] },
      }),
    ).rejects.toThrow("Пошкоджено журнал відміток у резервній копії Рутини.");

    expect(resolveClient).not.toHaveBeenCalled();
    expect(loadRoutineState()).toEqual(before);
    expect(
      db
        .prepare(
          "SELECT id FROM routine_entries WHERE user_id = ? AND deleted_at IS NULL",
        )
        .pluck()
        .all(userId),
    ).toEqual([`${habit.id}:2026-05-04`]);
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

    const recovered = buildRoutineBackupPayload().data;
    expect(recovered.habits).toMatchObject([
      {
        id: legacy.id,
        createdAt: legacy.createdAt,
        startDate: "2024-02-28",
        endDate: "2024-03-10",
      },
    ]);
    expect(recovered.completions).toEqual({
      [legacy.id]: ["2024-02-29", "2024-03-01"],
    });
  });

  it("заміщає дані навіть із холодним кешем і чекає підтвердження SQLite", async () => {
    clearSqliteRoutineStateCache();
    clearSqliteCompletionsCache();
    const imported = { ...habit, id: "h-walk", name: "Прогулятись" };
    let openClient!: () => void;
    const gate = new Promise<void>((resolve) => {
      openClient = resolve;
    });
    resolveClient.mockImplementationOnce(async () => {
      await gate;
      return client;
    });
    const settled = jest.fn();
    const restoring = restore({ habits: [imported] }).then(settled);
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(settled).not.toHaveBeenCalled();
      expect(loadRoutineState().habits).toEqual([]);
      expect(activeHabitIds()).toEqual([habit.id]);
      expect(buildRoutineBackupPayload).toThrow();
    } finally {
      openClient();
      await restoring;
    }

    expect(loadRoutineState()).toMatchObject({
      habits: [{ id: imported.id, name: imported.name, emoji: "droplet" }],
      habitOrder: [imported.id],
    });
    expect(activeHabitIds()).toEqual([imported.id]);
    expect(
      db
        .prepare("SELECT deleted_at FROM routine_entries WHERE user_id = ?")
        .get(userId),
    ).toEqual({ deleted_at: restoreAt });
  });

  it("після часткового збою повторно імпортує підтверджений знімок без втрати записаної звички", async () => {
    db.exec(`
      CREATE TRIGGER reject_backup_habit
      BEFORE INSERT ON routine_habits
      WHEN NEW.name = 'Збій під час імпорту'
      BEGIN
        SELECT RAISE(ABORT, 'test: SQLite write failed');
      END;
    `);
    const committed = { ...habit, id: "h-new", name: "Збережена звичка" };
    const rejected = {
      ...habit,
      id: "h-rejected",
      name: "Збій під час імпорту",
    };
    const retained = {
      ...habit,
      id: "h-retained",
      name: "Раніше збережена звичка",
    };
    await applyRoutineDualWriteOps(
      client,
      [{ kind: "habit-upsert", habit: retained }],
      { userId, clientTs: seedAt },
    );
    const skipDay = "2026-05-04";
    const skip = { reason: "travel", note: "Дорога", at: seedAt };
    const skipKey = habitSkipKey(retained.id, skipDay);
    db.prepare(
      "INSERT INTO routine_habit_skips (user_id, skip_key, reason, note, at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(userId, skipKey, skip.reason, skip.note, skip.at, seedAt);

    await expect(
      restore({ habits: [committed, rejected, retained] }),
    ).rejects.toThrow("Не вдалося записати дані після імпорту");

    const expectedHabitIds = [committed.id, retained.id];
    expect(activeHabitIds()).toEqual(expectedHabitIds);
    const exported = buildRoutineBackupPayload();
    writeAt = "2026-05-06T12:00:00.000Z";
    await applyRoutineBackupPayload(JSON.parse(JSON.stringify(exported)));

    expect(activeHabitIds()).toEqual(expectedHabitIds);
    expect(exported.data.habits.map((item) => item.id)).toEqual(
      expectedHabitIds,
    );
    expect(exported.data.skips).toEqual({ [retained.id]: { [skipDay]: skip } });
    expect(
      db
        .prepare(
          "SELECT reason, note, at FROM routine_habit_skips WHERE user_id = ? AND skip_key = ? AND deleted_at IS NULL",
        )
        .get(userId, skipKey),
    ).toEqual(skip);
  });

  it("не експортує застарілий кеш, якщо SQLite не підтверджує знімок після запису", async () => {
    const imported = { ...habit, id: "h-new", name: "Збережена звичка" };
    await expect(
      restoreWithUnreadableSqliteAfterWrite(imported),
    ).rejects.toThrow("Не вдалося записати дані після імпорту");

    expect(activeHabitIds()).toEqual([imported.id]);
    expect(buildRoutineBackupPayload).toThrow();

    await refreshSqliteCompletions(client, userId);
    expect(buildRoutineBackupPayload).toThrow();
    await refreshSqliteRoutineState(client, userId);
    expect(
      buildRoutineBackupPayload().data.habits.map((item) => item.id),
    ).toEqual([imported.id]);
  });

  it("зберігає сумісність порожнього обʼєкта старої копії", async () => {
    await restore({});

    expect(activeHabitIds()).toEqual([]);
    expect(loadRoutineState().habits).toEqual([]);
  });

  function restoreWithUnreadableSqliteAfterWrite(
    imported: Habit,
  ): Promise<void> {
    let wrote = false;
    resolveClient.mockResolvedValueOnce({
      ...client,
      async run(sql, params) {
        await client.run(sql, params);
        if (sql.includes("INSERT INTO routine_habits")) wrote = true;
      },
      all<R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ) {
        if (wrote) throw new Error("test: SQLite read after write failed");
        return client.all<R>(sql, params);
      },
    });
    return restore({ habits: [imported] });
  }
});
