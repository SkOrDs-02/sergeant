// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Збій read-boot при запису в холодний кеш (ревʼю 2026-11-29, раунд 2:
 * N1, N1b, N2) на СПРАВЖНЬОМУ SQLite (`better-sqlite3`, LWW `strictly-newer`).
 * `getSqliteDb` на буті кидає транзієнтно (`core/db/sqlite.ts`: наступний
 * виклик проходить). Інваріант: блоби порядку й prefs із холодного кеша НЕ
 * пишуться, а повтор читання накладає патч і пише їх звичайним шляхом.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sqliteMock = vi.hoisted(() => ({
  getSqliteDb: vi.fn(),
  readActiveSqliteUserId: vi.fn((): string | null => null),
}));
vi.mock("../../../core/db/sqlite.js", () => sqliteMock);
vi.mock("../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
vi.mock("@sergeant/db-schema/sqlite", () => ({
  enqueueOutboxIncrement: vi
    .fn()
    .mockResolvedValue({ ok: true, id: 1, inserted: true }),
}));

import { defaultRoutineState } from "@sergeant/routine-domain";
import { enqueueOutboxUpsert } from "../../../core/syncEngine/enqueueOutboxUpsert.js";
import { createHabit, loadRoutineState, setPref } from "./routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  isRoutineStateDiskLoaded,
} from "./sqliteReader";
import {
  ROUTINE_BOOT_RETRY_DELAYS_MS,
  __resetSqliteReadBootForTests,
  bootSqliteReadPath,
} from "./sqliteReadBoot";
import {
  __clearRoutineDualWriteContextForTests,
  applyRoutineDualWriteOps,
  diffRoutineDualWriteOps,
  registerRoutineDualWriteContext,
  routineDualWriteIdle,
} from "./sqliteWriter/index";
import { __resetRoutineLocalWriteWindowForTests } from "./localWriteWindow";
import {
  __resetRoutineReadBootStateForTests,
  markRoutineReadBootStarted,
  settleRoutineReadBoot,
} from "./readBootState";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "./sqliteWriter/__tests__/testSqlite";

const U = "u1";
let h: TestSqliteHandle;

function habit(id: string) {
  return {
    id,
    name: id,
    emoji: "",
    tagIds: [],
    categoryId: null,
    archived: false,
    recurrence: "daily",
    startDate: "2026-01-01",
    endDate: null,
    timeOfDay: "",
    reminderTimes: [],
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    createdAt: "2026-01-01T00:00:00.000Z",
  } as never;
}

/** «На диску»: a, b, c; порядок c, b, a; prefs з двома НЕдефолтними значеннями. */
async function seedDisk() {
  const base = defaultRoutineState();
  const seed = {
    ...base,
    habits: ["a", "b", "c"].map(habit),
    habitOrder: ["c", "b", "a"],
    prefs: {
      ...base.prefs,
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    },
  } as never;
  await applyRoutineDualWriteOps(
    h.client,
    diffRoutineDualWriteOps(base, seed),
    { userId: U, clientTs: "2026-01-01T00:00:00.000Z" },
  );
}

const diskOrder = (): string[] =>
  JSON.parse(
    (
      h.db
        .prepare("SELECT order_json FROM routine_habit_order WHERE user_id=?")
        .all(U)[0] as { order_json: string }
    ).order_json,
  );
const diskPrefs = (): Record<string, unknown> =>
  JSON.parse(
    (
      h.db
        .prepare("SELECT data_json FROM routine_prefs WHERE user_id=?")
        .all(U)[0] as { data_json: string }
    ).data_json,
  );
const outboxTables = (): string[] =>
  vi
    .mocked(enqueueOutboxUpsert)
    .mock.calls.map((c) => (c[1] as { table: string }).table);

function register() {
  return registerRoutineDualWriteContext({
    getUserId: () => U,
    getMigrationClient: async () => h.client,
    getNow: () => new Date().toISOString(),
  });
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function restart() {
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  __clearRoutineDualWriteContextForTests();
  __resetRoutineLocalWriteWindowForTests();
  __resetRoutineReadBootStateForTests();
  __resetSqliteReadBootForTests();
}

beforeEach(async () => {
  localStorage.clear();
  vi.mocked(enqueueOutboxUpsert).mockClear();
  restart();
  h = await createTestSqlite();
  await seedDisk();
  vi.mocked(enqueueOutboxUpsert).mockClear();
  // Перший виклик кидає (транзієнтний збій), наступні проходять.
  sqliteMock.getSqliteDb.mockReset();
  sqliteMock.getSqliteDb
    .mockRejectedValueOnce(new Error("transient"))
    .mockImplementation(async () => ({ migrationClient: () => h.client }));
});
afterEach(() => {
  vi.useRealTimers();
  restart();
  h.close();
});

describe("збій read-boot при записі в холодний кеш (справжній SQLite)", () => {
  it("N1: збій буту не пише блоби з холодного кеша, повтор накладає патч", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    register();
    markRoutineReadBootStarted();
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await vi.advanceTimersByTimeAsync(5);

    expect(await bootSqliteReadPath(U)).toBe(false);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await vi.advanceTimersByTimeAsync(5);

    // Диск не затерто, у outbox блобів немає, стан лишається «не прочитано».
    expect(diskOrder()).toEqual(["c", "b", "a"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
    expect(outboxTables()).not.toContain("routine_habit_order");
    expect(outboxTables()).not.toContain("routine_prefs");
    expect(isRoutineStateDiskLoaded()).toBe(false);

    // Повтор читання (backoff): диск прочитано, патч накладено, блоби пишуться.
    await vi.advanceTimersByTimeAsync(ROUTINE_BOOT_RETRY_DELAYS_MS[0] ?? 0);
    vi.useRealTimers();
    await tick(30);
    await routineDualWriteIdle();
    expect(isRoutineStateDiskLoaded()).toBe(true);
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a", "new"]);
  });

  it("N1b: одна pref на холодну, збій буту: інші prefs диска не скинуто, повтор дописує вибір", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    register();
    markRoutineReadBootStarted();
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", false);
    await vi.advanceTimersByTimeAsync(5);

    await bootSqliteReadPath(U);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await vi.advanceTimersByTimeAsync(5);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
    // Дефолт на диску: вибір людини (false) ще не записано.
    expect(diskPrefs()["showFinykSubscriptionsInCalendar"]).toBe(true);

    await vi.advanceTimersByTimeAsync(ROUTINE_BOOT_RETRY_DELAYS_MS[0] ?? 0);
    vi.useRealTimers();
    await tick(30);
    await routineDualWriteIdle();
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
      showFinykSubscriptionsInCalendar: false,
    });
  });

  it("N2: збій буту БЕЗ холодного запису, потім зміна порядку: повтор читання доносить її до диска", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    register();
    markRoutineReadBootStarted();
    expect(await bootSqliteReadPath(U)).toBe(false);
    settleRoutineReadBoot();
    expect(isRoutineStateDiskLoaded()).toBe(false);
    // Людина створює звичку, коли диск ще не прочитано (сесія «холодна»).
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await routineDualWriteIdle();
    await vi.advanceTimersByTimeAsync(5);
    expect(diskOrder()).toEqual(["c", "b", "a"]);

    await vi.advanceTimersByTimeAsync(ROUTINE_BOOT_RETRY_DELAYS_MS[0] ?? 0);
    vi.useRealTimers();
    await tick(30);
    await routineDualWriteIdle();
    expect(isRoutineStateDiskLoaded()).toBe(true);
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });
});
