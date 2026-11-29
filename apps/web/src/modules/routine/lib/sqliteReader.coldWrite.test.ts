// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Запис у холодний кеш ДО read-boot (ревʼю 2026-11-29, P3/P3b, дефекти D1-D4)
 * на СПРАВЖНЬОМУ SQLite (`better-sqlite3`, з LWW `strictly-newer`): мок-клієнт
 * без LWW ховав D1. Кожен сценарій звіряє кеш, вміст `routine_habit_order` і
 * `routine_prefs`, що пішло в outbox, і (де є рестарт) реплей журналу.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import {
  createHabit,
  deleteHabit,
  loadRoutineState,
  ROUTINE_STORAGE_ERROR,
  saveRoutineStateDurable,
  setHabitOrder,
  setPref,
} from "./routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteRoutineState,
  isRoutineStateDiskLoaded,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "./sqliteReader";
import {
  bootSqliteReadPath,
  __resetSqliteReadBootForTests,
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
  ROUTINE_READ_BOOT_RUN_CEILING_MS,
  __resetRoutineReadBootStateForTests,
  expectRoutineReadBootNow,
  isRoutineReadBootBlockingWrites,
  markRoutineReadBootStarted,
  settleRoutineReadBoot,
} from "./readBootState";
import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../../../core/db/storageBackendState";
import {
  DUAL_WRITE_JOURNAL_KEY,
  type DualWriteJournalEntry,
} from "../../../core/durability/dualWriteJournal";
import type { RoutineJournalPayload } from "./sqliteWriter/coldWriteGuard";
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
    {
      userId: U,
      clientTs: "2026-01-01T00:00:00.000Z",
    },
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
const diskHabitIds = (): string[] =>
  (
    h.db
      .prepare(
        "SELECT id FROM routine_habits WHERE user_id=? AND deleted_at IS NULL",
      )
      .all(U) as { id: string }[]
  )
    .map((r) => r.id)
    .sort();
const outboxTables = (): string[] =>
  vi
    .mocked(enqueueOutboxUpsert)
    .mock.calls.map((c) => (c[1] as { table: string }).table);

function register(getNow: () => string = () => new Date().toISOString()) {
  return registerRoutineDualWriteContext({
    getUserId: () => U,
    getMigrationClient: async () => h.client,
    getNow,
  });
}
async function bootRead() {
  await Promise.all([
    refreshSqliteCompletions(h.client, U),
    refreshSqliteRoutineState(h.client, U),
  ]);
}
const journalEntries = (): DualWriteJournalEntry<RoutineJournalPayload>[] =>
  JSON.parse(localStorage.getItem(DUAL_WRITE_JOURNAL_KEY) ?? "[]");
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** «Вкладка померла»: памʼять модулів скинуто, localStorage і база лишились. */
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
});
afterEach(() => {
  vi.useRealTimers();
  restart();
  h.close();
});

describe("запис у холодний кеш до read-boot (справжній SQLite)", () => {
  it("V0: контекст є, boot у польоті: порядок і prefs диска живі, у outbox блоби лише після читання", async () => {
    register();
    markRoutineReadBootStarted();
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await tick();
    expect(outboxTables()).not.toContain("routine_habit_order");
    expect(outboxTables()).not.toContain("routine_prefs");
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();

    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
    expect(diskHabitIds()).toEqual(["a", "b", "c", "new"]);
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a", "new"]);
    expect(
      outboxTables().filter((t) => t === "routine_habit_order"),
    ).toHaveLength(1);
  });

  it("V1 (D1): запис до реєстрації, boot раніше, годинник сталий: корекція не губиться", async () => {
    createHabit(loadRoutineState(), { name: "Нова", id: "new" }); // буфер
    await bootRead(); // boot раніше за реєстрацію
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a", "new"]);
    register(() => "2026-11-29T10:00:00.000Z"); // flush одним мс
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({ showFizrukInCalendar: false });
    expect(getCachedSqliteRoutineState().habitOrder).toEqual([
      "c",
      "b",
      "a",
      "new",
    ]);
  });

  it("V1b: те саме зі справжнім годинником", async () => {
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await bootRead();
    register();
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });

  it("V1c: контроль, монотонний годинник контексту", async () => {
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await bootRead();
    let t = Date.parse("2026-11-29T10:00:00.000Z");
    register(() => new Date(t++).toISOString());
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });

  it("V2 (D2): стеля очікування минула до старту boot, опи все одно чекають SELECT", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expectRoutineReadBootNow(); // module-scope імпорт хука
    vi.advanceTimersByTime(8_001); // повільний /me
    vi.useRealTimers();
    markRoutineReadBootStarted();
    expect(isRoutineReadBootBlockingWrites()).toBe(true);
    register();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(s1, "showFinykSubscriptionsInCalendar", false);
    await tick(20);
    expect(diskHabitIds()).toEqual(["a", "b", "c"]); // опи не лягли до SELECT
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();

    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
      showFinykSubscriptionsInCalendar: false,
    });
  });

  it("D2: стеля буту рахується від його старту й відпускає запис, а блоби все одно чекають диск", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    markRoutineReadBootStarted();
    register();
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    vi.advanceTimersByTime(ROUTINE_READ_BOOT_RUN_CEILING_MS + 1);
    vi.useRealTimers();
    await tick(20);
    expect(isRoutineReadBootBlockingWrites()).toBe(false);
    expect(diskHabitIds()).toContain("new"); // звичайні опи пройшли за стелею
    expect(isRoutineStateDiskLoaded()).toBe(false);
    expect(diskOrder()).toEqual(["c", "b", "a"]); // блобів нема, диск не затерто
    expect(diskPrefs()).toMatchObject({ routineRemindersEnabled: true });

    await bootRead(); // boot дочитав уже після стелі
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });

  it("V3 (D4): вкладку закрито до рішення boot, після рестарту реплей не затирає порядок", async () => {
    register();
    markRoutineReadBootStarted();
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await tick();
    expect(diskOrder()).toEqual(["c", "b", "a"]);
    restart();

    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    register();
    await tick(50);
    await routineDualWriteIdle();
    await tick(20);
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({ showFizrukInCalendar: false });
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a", "new"]);
    // патч знято, повторний рестарт нічого не накладає
    restart();
    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    register();
    await tick(30);
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });

  it("V3b (D4): рестарт ДО boot наступного запуску, реплей раніше за читання диска", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(s1, "showFinykSubscriptionsInCalendar", false);
    await tick();
    restart();

    register(); // реплей до читання диска
    markRoutineReadBootStarted();
    await tick(10);
    await bootRead();
    settleRoutineReadBoot();
    await tick(50);
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
      showFinykSubscriptionsInCalendar: false,
    });
  });

  it("V4 (D3): pref перемкнуто туди й назад до boot, явний вибір (дефолт) виграє, решта диска цілі", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = setPref(loadRoutineState(), "routineRemindersEnabled", true);
    setPref(s1, "routineRemindersEnabled", false); // назад до дефолту
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: false, // диск мав true, людина обрала false
      showFizrukInCalendar: false,
    });
    expect(loadRoutineState().prefs.routineRemindersEnabled).toBe(false);
    expect(getCachedSqliteRoutineState().prefs.routineRemindersEnabled).toBe(
      false,
    );
  });

  it("V5 (D3): створив і видалив звичку до boot: порядок диска цілий", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    deleteHabit(s1, "new");
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a"]);
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a"]);
    expect(diskHabitIds()).toEqual(["a", "b", "c"]);
  });

  it("явний вибір, рівний дефолту, коли на диску інше: людина виграє й після рестарту", async () => {
    register();
    markRoutineReadBootStarted();
    setPref(loadRoutineState(), "showFizrukInCalendar", true); // дефолт, диск: false
    await tick();
    restart();
    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    register();
    await tick(50);
    await routineDualWriteIdle();
    expect(diskPrefs()).toMatchObject({
      showFizrukInCalendar: true,
      routineRemindersEnabled: true,
    });
  });

  it("два холодні записи поспіль: порядок диска + обидві нові у порядку створення", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Н1", id: "n1" });
    createHabit(s1, { name: "Н2", id: "n2" });
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "n1", "n2"]);
    expect(diskHabitIds()).toEqual(["a", "b", "c", "n1", "n2"]);
  });

  it("холодний запис, потім звичайний після boot: порядок не відкочується", async () => {
    register();
    markRoutineReadBootStarted();
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    createHabit(loadRoutineState(), { name: "Друга", id: "second" });
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", false);
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new", "second"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFinykSubscriptionsInCalendar: false,
    });
  });

  it("boot упав (N1): блоби з холодного кеша НЕ пишуться, диск і outbox цілі, патч лишається", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(s1, "showFinykSubscriptionsInCalendar", false);
    await tick();
    // jsdom без воркера: getSqliteDb() кидає, boot ловить помилку.
    expect(await bootSqliteReadPath(U)).toBe(false);
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    expect(isRoutineStateDiskLoaded()).toBe(false);
    expect(diskOrder()).toEqual(["c", "b", "a"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
    expect(outboxTables()).not.toContain("routine_habit_order");
    expect(outboxTables()).not.toContain("routine_prefs");
    // Наступний старт накладає патч із журналу на прочитаний диск.
    restart();
    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    register();
    await tick(50);
    await routineDualWriteIdle();
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
    expect(diskPrefs()).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
      showFinykSubscriptionsInCalendar: false,
    });
  });

  it("N3: патч із журналу (сесія 1) не перекриває новіший вибір сесії 2, зроблений на холодну", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(s1, "showFinykSubscriptionsInCalendar", false);
    await tick();
    restart();
    // Сесія 2: реплей до читання диска, людина повертає pref у true.
    register();
    markRoutineReadBootStarted();
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", true);
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await tick(50);
    await routineDualWriteIdle();
    expect(loadRoutineState().prefs["showFinykSubscriptionsInCalendar"]).toBe(
      true,
    );
    expect(diskPrefs()["showFinykSubscriptionsInCalendar"]).toBe(true);
    expect(diskOrder()).toEqual(["c", "b", "a", "new"]);
  });

  it("N3b: патч із журналу, що доїхав ПІСЛЯ читання диска, не перекриває вибір, зроблений після читання", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    setPref(s1, "showFinykSubscriptionsInCalendar", false);
    await tick();
    restart();
    // Сесія 2: диск прочитано, людина обирає true, і лише потім реєструється контекст.
    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", true);
    register();
    await tick(50);
    await routineDualWriteIdle();
    await tick(30);
    expect(loadRoutineState().prefs["showFinykSubscriptionsInCalendar"]).toBe(
      true,
    );
    expect(diskPrefs()["showFinykSubscriptionsInCalendar"]).toBe(true);
  });

  it("N4: у :memory: патч не реплеїться на кожному буті й не відкочує новіший теплий вибір", async () => {
    noteActiveSqliteVfs("memory");
    try {
      register();
      markRoutineReadBootStarted();
      setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", false);
      await tick();
      await bootRead();
      settleRoutineReadBoot();
      await routineDualWriteIdle();
      await tick(30);
      // Теплий вибір: людина передумала.
      setPref(loadRoutineState(), "showFinykSubscriptionsInCalendar", true);
      await routineDualWriteIdle();
      await tick(30);
      // Д4: застосований і замінений блоб-записом патч знято фізично, а не
      // лишено з прапором (спільні 200 слотів журналу).
      expect(journalEntries().some((e) => e.payload.coldPatch)).toBe(false);
      const before = journalEntries().length;

      for (let boot = 0; boot < 2; boot++) {
        restart();
        h.close();
        h = await createTestSqlite(); // `:memory:` порожній на кожному буті
        register();
        markRoutineReadBootStarted();
        await bootRead();
        settleRoutineReadBoot();
        await routineDualWriteIdle();
        await tick(50);
        await routineDualWriteIdle();
        await tick(30);
        expect(
          loadRoutineState().prefs["showFinykSubscriptionsInCalendar"],
        ).toBe(true);
        expect(diskPrefs()["showFinykSubscriptionsInCalendar"]).toBe(true);
      }
      // Реплей не додає корекцій у журнал (ризик витіснення MAX_ENTRIES).
      expect(journalEntries().length).toBe(before);
    } finally {
      __resetActiveSqliteVfsForTests();
    }
  });

  it("N5: перестановка порядку до читання диска зберігається відносним порядком", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "X", id: "x" });
    const s2 = createHabit(s1, { name: "Y", id: "y" });
    setHabitOrder(s2, ["y", "x"]);
    await tick();
    await bootRead();
    settleRoutineReadBoot();
    await routineDualWriteIdle();
    await tick(30);
    expect(diskOrder()).toEqual(["c", "b", "a", "y", "x"]);
    expect(loadRoutineState().habitOrder).toEqual(["c", "b", "a", "y", "x"]);
  });

  it("N5b: перестановка переживає рестарт (патч у журналі несе явну послідовність)", async () => {
    register();
    markRoutineReadBootStarted();
    const s1 = createHabit(loadRoutineState(), { name: "X", id: "x" });
    const s2 = createHabit(s1, { name: "Y", id: "y" });
    setHabitOrder(s2, ["y", "x"]);
    await tick();
    restart();
    markRoutineReadBootStarted();
    await bootRead();
    settleRoutineReadBoot();
    register();
    await tick(50);
    await routineDualWriteIdle();
    await tick(30);
    expect(diskOrder()).toEqual(["c", "b", "a", "y", "x"]);
  });

  it("ризик 1: патч не ліг у журнал (квота): durable-запис повертає false і дає ту саму помилку сховища", async () => {
    register();
    const errors: string[] = [];
    const onError = (e: Event) =>
      errors.push((e as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener(ROUTINE_STORAGE_ERROR, onError);
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    try {
      const base = defaultRoutineState();
      const next = {
        ...base,
        prefs: { ...base.prefs, showFinykSubscriptionsInCalendar: false },
      };
      expect(await saveRoutineStateDurable(next)).toBe(false);
      expect(errors).toContain("sqlite write errored");
    } finally {
      spy.mockRestore();
      window.removeEventListener(ROUTINE_STORAGE_ERROR, onError);
    }
  });

  it("ризик 1 (контроль): патч ліг у журнал, durable-запис підтверджується", async () => {
    register();
    const base = defaultRoutineState();
    const next = {
      ...base,
      prefs: { ...base.prefs, showFinykSubscriptionsInCalendar: false },
    };
    expect(await saveRoutineStateDurable(next)).toBe(true);
  });

  it("saveRoutineStateDurable (FTUX) не зависає і підтверджує звичайні опи", async () => {
    register();
    const next = {
      ...defaultRoutineState(),
      habits: [habit("p1")],
      habitOrder: ["p1"],
    } as never;
    const durable = await Promise.race([
      saveRoutineStateDurable(next),
      tick(2_000).then(() => "hang"),
    ]);
    expect(durable).toBe(true);
    expect(diskHabitIds()).toContain("p1");
  });

  it("без запису до boot диск публікується як є (регрес: звичайний шлях)", async () => {
    await bootRead();
    const s = loadRoutineState();
    expect(s.habits).toHaveLength(3);
    expect(s.habitOrder).toEqual(["c", "b", "a"]);
  });
});
