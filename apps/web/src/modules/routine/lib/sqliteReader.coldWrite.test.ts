// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Запис у холодний кеш ДО read-boot (ревʼю 2026-11-29, P3/P3b): наявні звички,
 * їхній порядок і prefs мають пережити, нова звичка лишається видимою, а
 * whole-blob рядки в SQLite отримують злитий, а не порожній стан.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHabit, loadRoutineState, setPref } from "./routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteRoutineState,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "./sqliteReader";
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

interface Run {
  sql: string;
  params: unknown[];
}

const habitRow = (id: string) => ({
  id,
  name: id,
  emoji: "",
  tag_ids_json: "[]",
  category_id: null,
  archived: 0,
  paused: 0,
  recurrence: "daily",
  start_date: "2026-01-01",
  end_date: null,
  time_of_day: "",
  reminder_times_json: "[]",
  weekdays_json: "[0,1,2,3,4,5,6]",
  pause_intervals_json: "[]",
  weekly_target_history_json: "[]",
  created_at: "2026-01-01T00:00:00.000Z",
  count_target: null,
  count_unit: null,
  auto_mark_source: null,
});

/** «На диску» лежать a, b, c з ручним порядком c, b, a і prefs. */
function diskClient(runs: Run[], gate?: Promise<void>) {
  return {
    async all(sql: string) {
      if (sql.includes("FROM routine_habits"))
        return ["a", "b", "c"].map(habitRow);
      if (sql.includes("routine_habit_order")) {
        return [{ order_json: '["c","b","a"]' }];
      }
      if (sql.includes("routine_prefs")) {
        return [{ data_json: '{"routineRemindersEnabled":true}' }];
      }
      return [];
    },
    async run(sql: string, params: unknown[]) {
      if (gate) await gate;
      runs.push({ sql, params });
      return { changes: 1 };
    },
    async exec() {},
  } as never;
}

function register(client: never) {
  return registerRoutineDualWriteContext({
    getUserId: () => "u1",
    getMigrationClient: async () => client,
    getNow: () => new Date().toISOString(),
  });
}

const lastWrite = (runs: Run[], table: string) =>
  [...runs].reverse().find((r) => r.sql.includes(table))?.params?.[1];

beforeEach(() => {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  __clearRoutineDualWriteContextForTests();
  __resetRoutineLocalWriteWindowForTests();
  __resetRoutineReadBootStateForTests();
});

describe("запис у холодний кеш до read-boot", () => {
  it("P3: запис у польоті під час boot-refresh не ховає звички й не затирає порядок та prefs", async () => {
    const runs: Run[] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const client = diskClient(runs, gate);
    register(client);

    expect(loadRoutineState().habits).toHaveLength(0);
    createHabit(loadRoutineState(), { name: "Нова", id: "new" });

    await refreshSqliteCompletions(client, "u1");
    await refreshSqliteRoutineState(client, "u1");

    const afterBoot = loadRoutineState();
    expect(afterBoot.habits.map((h) => h.id).sort()).toEqual([
      "a",
      "b",
      "c",
      "new",
    ]);
    expect(afterBoot.habitOrder).toEqual(["c", "b", "a", "new"]);
    expect(afterBoot.prefs.routineRemindersEnabled).toBe(true);

    open();
    await routineDualWriteIdle();
    // Останній запис порядку в SQLite: диск + нова, а не ["new"].
    expect(JSON.parse(String(lastWrite(runs, "routine_habit_order")))).toEqual([
      "c",
      "b",
      "a",
      "new",
    ]);
    expect(loadRoutineState().habits.map((h) => h.id)).toContain("a");

    // Наступна зміна pref пише блоб із прочитаними prefs, а не з дефолтами.
    runs.length = 0;
    setPref(loadRoutineState(), "showFizrukInCalendar", false);
    await routineDualWriteIdle();
    expect(JSON.parse(String(lastWrite(runs, "routine_prefs")))).toMatchObject({
      routineRemindersEnabled: true,
      showFizrukInCalendar: false,
    });
  });

  it("P3b: boot встиг раніше за реєстрацію контексту, нова звичка не зникає", async () => {
    const runs: Run[] = [];
    const client = diskClient(runs);
    createHabit(loadRoutineState(), { name: "Нова", id: "new" }); // у буфері

    await refreshSqliteCompletions(client, "u1");
    await refreshSqliteRoutineState(client, "u1");
    expect(loadRoutineState().habits.map((h) => h.id)).toContain("new");
    expect(loadRoutineState().habits.map((h) => h.id)).toContain("a");

    register(client);
    await routineDualWriteIdle();

    expect(getCachedSqliteRoutineState().habits.map((h) => h.id)).toContain(
      "new",
    );
    expect(getCachedSqliteRoutineState().habitOrder).toEqual([
      "c",
      "b",
      "a",
      "new",
    ]);
    expect(JSON.parse(String(lastWrite(runs, "routine_habit_order")))).toEqual([
      "c",
      "b",
      "a",
      "new",
    ]);
  });

  it("опи не торкаються диска, доки read-boot не прочитав його", async () => {
    const runs: Run[] = [];
    const client = diskClient(runs);
    register(client);
    markRoutineReadBootStarted();

    createHabit(loadRoutineState(), { name: "Нова", id: "new" });
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toHaveLength(0);

    await refreshSqliteCompletions(client, "u1");
    await refreshSqliteRoutineState(client, "u1");
    settleRoutineReadBoot();
    await routineDualWriteIdle();

    expect(runs.length).toBeGreaterThan(0);
    expect(JSON.parse(String(lastWrite(runs, "routine_habit_order")))).toEqual([
      "c",
      "b",
      "a",
      "new",
    ]);
  });

  it("без запису до boot диск публікується як є (регрес: звичайний шлях)", async () => {
    const client = diskClient([]);
    await refreshSqliteCompletions(client, "u1");
    await refreshSqliteRoutineState(client, "u1");
    const s = loadRoutineState();
    expect(s.habits).toHaveLength(3);
    expect(s.habitOrder).toEqual(["c", "b", "a"]);
  });
});
