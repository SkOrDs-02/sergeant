// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Регресія «створив одразу -> відмітив -> перезавантажив одразу» (прогін
 * 2026-11-29, `routine-critical-path`, 5 з 5 на продакшн-збірці) на СПРАВЖНЬОМУ
 * SQLite (`better-sqlite3`). Послідовність:
 *   1. сторінка 1: холодний запис звички й відмітки (диск не прочитано), сторінка
 *      помирає до коміту в SQL: у журналі лишились патч, `habit-upsert` і
 *      `completion-add`;
 *   2. сторінка 2: read-boot читає ще порожню базу (кеш стає «теплим» порожнім
 *      знімком), реплей журналу пише звичку й відмітку на диск.
 * Інваріант: після реплею запис знято з журналу, рядки лежать на диску, а кеш
 * і екран бачать їх БЕЗ ще одного перезавантаження. Раніше перечитування кеша
 * після реплею відкидав гвард «запис у польоті» (реплей запускає кілька записів
 * і корекцію порядку водночас), звичка була на диску, а на екрані «Звичок ще
 * немає» до наступного reload.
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

import { ROUTINE_EVENT } from "@sergeant/routine-domain";
import { pendingDualWrites } from "../../../core/durability/dualWriteJournal";
import type { RoutineJournalPayload } from "./sqliteWriter/coldWriteGuard";
import {
  createHabit,
  deleteHabit,
  loadRoutineState,
  toggleHabitCompletion,
} from "./routineStorage";
import { anchoredTodayKey } from "./dayAnchor";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "./sqliteReader";
import {
  __resetSqliteReadBootForTests,
  bootSqliteReadPath,
} from "./sqliteReadBoot";
import {
  __clearRoutineDualWriteContextForTests,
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

const U = "local-anon";
let h: TestSqliteHandle;

function restartPage() {
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  __clearRoutineDualWriteContextForTests();
  __resetRoutineLocalWriteWindowForTests();
  __resetRoutineReadBootStateForTests();
  __resetSqliteReadBootForTests();
}

const ctx = (migrationClient: () => Promise<typeof h.client>) => ({
  getUserId: () => U,
  getMigrationClient: migrationClient,
  getNow: () => new Date().toISOString(),
});

const diskHabits = (): string[] =>
  (
    h.db
      .prepare(
        "SELECT id FROM routine_habits WHERE user_id=? AND deleted_at IS NULL",
      )
      .all(U) as { id: string }[]
  ).map((r) => r.id);
const diskEntries = (): number =>
  (
    h.db
      .prepare(
        "SELECT id FROM routine_entries WHERE user_id=? AND deleted_at IS NULL",
      )
      .all(U) as unknown[]
  ).length;

beforeEach(async () => {
  localStorage.clear();
  restartPage();
  h = await createTestSqlite();
  sqliteMock.getSqliteDb.mockReset();
  sqliteMock.getSqliteDb.mockImplementation(async () => ({
    migrationClient: () => h.client,
  }));
});
afterEach(() => {
  restartPage();
  h.close();
});

/** Сторінка 1: холодні записи, SQL не доходить (сторінка померла до коміту). */
function firstPageWritesThenDies(opts: { alsoDelete?: boolean } = {}) {
  registerRoutineDualWriteContext(ctx(() => new Promise(() => {})));
  markRoutineReadBootStarted();
  let s = createHabit(loadRoutineState(), { name: "Читати", id: "h1" });
  if (opts.alsoDelete) {
    s = deleteHabit(s, "h1");
  } else {
    toggleHabitCompletion(s, "h1", anchoredTodayKey());
  }
}

describe("реплей журналу після миттєвого reload (справжній SQLite)", () => {
  it("звичка й відмітка видимі в кеші й на диску без ще одного reload, журнал знято", async () => {
    firstPageWritesThenDies();
    expect(
      pendingDualWrites<RoutineJournalPayload>("routine", U).map((e) =>
        e.payload.coldPatch
          ? "patch"
          : e.payload.ops.map((o) => o.kind).join("+"),
      ),
    ).toEqual([
      "patch",
      "habit-upsert",
      "completion-add+completion-event-append",
    ]);

    // Сторінка 2: бут читає порожню базу, реплей чекає на нього.
    restartPage();
    markRoutineReadBootStarted();
    const events = vi.fn();
    window.addEventListener(ROUTINE_EVENT, events);
    try {
      registerRoutineDualWriteContext(ctx(async () => h.client));
      expect(await bootSqliteReadPath(U)).toBe(true);
      settleRoutineReadBoot();
      await routineDualWriteIdle();

      expect(diskHabits()).toEqual(["h1"]);
      expect(diskEntries()).toBe(1);
      expect(pendingDualWrites("routine", U)).toEqual([]);
      // Кеш і екран: те саме, що на диску.
      expect(getCachedSqliteRoutineState().habits.map((x) => x.id)).toEqual([
        "h1",
      ]);
      expect(getCachedSqliteRoutineState().habitOrder).toEqual(["h1"]);
      expect(getCachedSqliteCompletions().completions["h1"]).toEqual([
        anchoredTodayKey(),
      ]);
      expect(loadRoutineState().habits.map((x) => x.id)).toEqual(["h1"]);
      expect(events).toHaveBeenCalled();
    } finally {
      window.removeEventListener(ROUTINE_EVENT, events);
    }
  });

  it("створив і одразу видалив: звички немає ні на диску, ні в кеші, порядок не зламано", async () => {
    firstPageWritesThenDies({ alsoDelete: true });

    restartPage();
    markRoutineReadBootStarted();
    registerRoutineDualWriteContext(ctx(async () => h.client));
    expect(await bootSqliteReadPath(U)).toBe(true);
    settleRoutineReadBoot();
    await routineDualWriteIdle();

    expect(diskHabits()).toEqual([]);
    expect(getCachedSqliteRoutineState().habits).toEqual([]);
    expect(getCachedSqliteRoutineState().habitOrder).toEqual([]);
    expect(pendingDualWrites("routine", U)).toEqual([]);
  });
});
