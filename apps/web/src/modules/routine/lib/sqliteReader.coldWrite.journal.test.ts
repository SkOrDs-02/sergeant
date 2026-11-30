// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Журнал записів-патчів холодного старту на СПРАВЖНЬОМУ SQLite
 * (`better-sqlite3`, LWW `strictly-newer`), залишкові ризики фінальної
 * перевірки 2026-11-29:
 *   - звичайний запис, чий патч не ліг у журнал, шле ту саму подію
 *     `ROUTINE_STORAGE_ERROR`, що й збій SQL, один раз на сесію;
 *   - Д2: патч перекритий лише записом із маркером `coversPatches`, а не будь-
 *     яким пізнішим блоб-записом (його могла зробити інша вкладка);
 *   - Д4: диск не читається всю сесію, послідовні патчі зливаються в один
 *     запис; застосований патч знімається з журналу і в `:memory:`.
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

import {
  ROUTINE_STORAGE_ERROR,
  defaultRoutineState,
} from "@sergeant/routine-domain";
import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../../../core/db/storageBackendState";
import {
  journalDualWrite,
  pendingDualWrites,
} from "../../../core/durability/dualWriteJournal";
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
import type { RoutineJournalPayload } from "./sqliteWriter/coldWriteGuard";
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

/** «На диску»: a, b, c; порядок c, b, a. */
async function seedDisk() {
  const base = defaultRoutineState();
  const seed = {
    ...base,
    habits: ["a", "b", "c"].map(habit),
    habitOrder: ["c", "b", "a"],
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

const patchEntries = () =>
  pendingDualWrites<RoutineJournalPayload>("routine", U).filter(
    (e) => e.payload.coldPatch !== undefined,
  );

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
  __resetActiveSqliteVfsForTests();
}

/** Блоб-запис порядку так, як його зробила б інша вкладка (без маркера патчів). */
function otherTabOrderBlob(extra?: Partial<RoutineJournalPayload>) {
  const base = defaultRoutineState();
  const withHabits = {
    ...base,
    habits: ["a", "b", "c"].map(habit),
    habitOrder: [] as string[],
  } as never;
  const ordered = {
    ...(withHabits as object),
    habitOrder: ["c", "b", "a"],
  } as never;
  const ops = diffRoutineDualWriteOps(withHabits, ordered).filter(
    (op) => op.kind === "habit-order-set",
  );
  expect(ops).toHaveLength(1);
  return {
    ops,
    clientTs: new Date(Date.now() - 1000).toISOString(),
    ...extra,
  } as RoutineJournalPayload;
}

beforeEach(async () => {
  localStorage.clear();
  restart();
  h = await createTestSqlite();
  await seedDisk();
  sqliteMock.getSqliteDb.mockReset();
  sqliteMock.getSqliteDb.mockImplementation(async () => ({
    migrationClient: () => h.client,
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  restart();
  h.close();
});

describe("патч не ліг у журнал (звичайний, не durable запис)", () => {
  it("шле ROUTINE_STORAGE_ERROR один раз на сесію, а не на кожен запис", () => {
    register();
    markRoutineReadBootStarted();
    const onErr = vi.fn();
    window.addEventListener(ROUTINE_STORAGE_ERROR, onErr);
    // Квота / приватний режим: нічого не пишеться в localStorage.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", false);
    setPref(loadRoutineState(), "routineRemindersEnabled", true);
    window.removeEventListener(ROUTINE_STORAGE_ERROR, onErr);
    expect(patchEntries()).toHaveLength(0);
    expect(onErr).toHaveBeenCalledTimes(1);
  });

  it("коли патч ліг у журнал, банера немає", () => {
    register();
    markRoutineReadBootStarted();
    const onErr = vi.fn();
    window.addEventListener(ROUTINE_STORAGE_ERROR, onErr);
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    window.removeEventListener(ROUTINE_STORAGE_ERROR, onErr);
    expect(onErr).not.toHaveBeenCalled();
    expect(patchEntries()).toHaveLength(1);
  });
});

describe("Д2: патч перекритий лише записом із маркером «патч враховано»", () => {
  it("блоб-запис іншої вкладки (без маркера) НЕ відкидає намір", async () => {
    journalDualWrite<RoutineJournalPayload>("routine", U, {
      ops: [],
      clientTs: new Date(Date.now() - 2000).toISOString(),
      coldPatch: { prefs: {}, orderAdded: ["a"], orderRemoved: ["b"] },
    });
    journalDualWrite<RoutineJournalPayload>("routine", U, otherTabOrderBlob());

    register();
    markRoutineReadBootStarted();
    expect(await bootSqliteReadPath(U)).toBe(true);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await tick(20);
    await routineDualWriteIdle();

    // Намір «прибрати b» дожив до диска попри пізніший блоб без маркера.
    expect(diskOrder()).toEqual(["c", "a"]);
    expect(patchEntries()).toHaveLength(0);
  });

  it("блоб із маркером coversPatches перекриває патч: той не накладається і знімається", async () => {
    const patchId = journalDualWrite<RoutineJournalPayload>("routine", U, {
      ops: [],
      clientTs: new Date(Date.now() - 2000).toISOString(),
      coldPatch: { prefs: {}, orderAdded: [], orderRemoved: ["b"] },
    });
    journalDualWrite<RoutineJournalPayload>(
      "routine",
      U,
      otherTabOrderBlob({ coversPatches: [patchId] }),
    );

    register();
    markRoutineReadBootStarted();
    await bootSqliteReadPath(U);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await tick(20);
    await routineDualWriteIdle();

    expect(diskOrder()).toEqual(["c", "b", "a"]);
    expect(patchEntries()).toHaveLength(0);
  });
});

describe("Д4: диск не читається всю сесію", () => {
  async function failedBootWithManyWrites() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sqliteMock.getSqliteDb
      .mockReset()
      .mockRejectedValueOnce(new Error("transient"))
      .mockImplementation(async () => ({ migrationClient: () => h.client }));
    register();
    markRoutineReadBootStarted();
    createHabit(loadRoutineState(), { name: "Нова", id: "n1" });
    createHabit(loadRoutineState(), { name: "Друга", id: "n2" });
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", false);
    await vi.advanceTimersByTimeAsync(5);
    expect(await bootSqliteReadPath(U)).toBe(false);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
  }

  async function recover() {
    await vi.advanceTimersByTimeAsync(ROUTINE_BOOT_RETRY_DELAYS_MS[0] ?? 0);
    vi.useRealTimers();
    await tick(30);
    await routineDualWriteIdle();
    await tick(10);
  }

  it("послідовні холодні патчі зливаються в ОДИН запис журналу", async () => {
    await failedBootWithManyWrites();
    const entries = patchEntries();
    expect(entries).toHaveLength(1);
    const patch = entries[0]!.payload.coldPatch!;
    expect(patch.orderAdded).toEqual(["n1", "n2"]);
    expect(patch.prefs).toMatchObject({
      showFinykSubscriptionsInCalendar: false,
    });
    expect(isRoutineStateDiskLoaded()).toBe(false);

    await recover();
    expect(isRoutineStateDiskLoaded()).toBe(true);
    expect(diskOrder()).toEqual(["c", "b", "a", "n1", "n2"]);
    expect(patchEntries()).toHaveLength(0);
  });

  it(":memory:: застосований патч знімається з журналу фізично, а не лишається з прапором", async () => {
    noteActiveSqliteVfs("memory");
    await failedBootWithManyWrites();
    expect(patchEntries()).toHaveLength(1);

    await recover();
    expect(diskOrder()).toEqual(["c", "b", "a", "n1", "n2"]);
    expect(patchEntries()).toHaveLength(0);
  });
});
