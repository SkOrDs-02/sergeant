/** Status: Active. Архів і відновлення звички в SQLite через мобільний екран. */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import Database from "better-sqlite3";
import { AccessibilityInfo } from "react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  completionNoteKey,
  defaultRoutineState,
} from "@sergeant/routine-domain";

import { ToastContainer, ToastProvider } from "@/components/ui/Toast";
import { _getMMKVInstance } from "@/lib/storage";
import { migrateRoutine } from "../../lib/clientMigrate";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "../../lib/sqliteReader";
import {
  dualWriteRoutineState,
  registerRoutineDualWriteContext,
} from "../../lib/sqliteWriter";
import { HabitsPage } from "./HabitsPage";

const USER_ID = "routine-test-user";
const DAY = "2026-12-27";
const NOTE_KEY = completionNoteKey("water", DAY);
const KEEP_NOTE_KEY = completionNoteKey("reading", DAY);

let db: ReturnType<typeof Database>;
let client: SqliteMigrationClient;
let unregisterWriter: () => void;

beforeEach(async () => {
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  _getMMKVInstance().clearAll();
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(true);

  db = new Database(":memory:");
  client = {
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
  let now = Date.parse("2026-12-28T10:00:00.000Z");
  unregisterWriter = registerRoutineDualWriteContext({
    getUserId: () => USER_ID,
    getMigrationClient: async () => client,
    getNow: () => new Date(now++).toISOString(),
  });
  const seed = await dualWriteRoutineState(defaultRoutineState(), {
    ...defaultRoutineState(),
    habits: [
      { id: "water", name: "Випити воду", recurrence: "daily" },
      { id: "reading", name: "Почитати", recurrence: "daily" },
    ],
    habitOrder: ["reading", "water"],
    completions: { water: [DAY], reading: [DAY] },
    completionNotes: {
      [NOTE_KEY]: "Після прогулянки",
      [KEEP_NOTE_KEY]: "Пʼять сторінок",
    },
  });
  expect(seed).toMatchObject({ status: "applied", result: { errored: 0 } });
  await refreshSqliteRoutineState(client, USER_ID);
  await refreshSqliteCompletions(client, USER_ID);
});

afterEach(() => {
  cleanup();
  unregisterWriter?.();
  db?.close();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  jest.restoreAllMocks();
});

function openHabits() {
  render(
    <ToastProvider>
      <HabitsPage testID="habits" />
      <ToastContainer />
    </ToastProvider>,
  );
}

function readHabitRows() {
  return db
    .prepare(
      `SELECT id, archived FROM routine_habits
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY id`,
    )
    .all(USER_ID);
}

function readCompletionRows() {
  return db
    .prepare(
      `SELECT id FROM routine_entries
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY id`,
    )
    .pluck()
    .all(USER_ID);
}

function readNoteRows() {
  return db
    .prepare(
      `SELECT note_key, note FROM routine_completion_notes
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY note_key`,
    )
    .all(USER_ID);
}

it("archives and restores a habit without deleting its saved completion", async () => {
  openHabits();
  await act(async () => {
    fireEvent.press(
      screen.getByRole("button", { name: "Відправити Випити воду в архів" }),
    );
  });
  expect(screen.queryByText("Випити воду")).toBeNull();
  fireEvent.press(screen.getByTestId("habits-archive-toggle"));
  expect(screen.getByText("Випити воду")).toBeTruthy();
  await waitFor(() => {
    expect(readHabitRows()).toContainEqual({ id: "water", archived: 1 });
    expect(readCompletionRows()).toContain(`water:${DAY}`);
    expect(readNoteRows()).toContainEqual({
      note_key: NOTE_KEY,
      note: "Після прогулянки",
    });
  });

  await act(async () => {
    fireEvent.press(
      screen.getByRole("button", { name: "Відновити Випити воду з архіву" }),
    );
  });

  expect(screen.getByText("Архів порожній.")).toBeTruthy();
  await waitFor(() => {
    expect(readHabitRows()).toContainEqual({ id: "water", archived: 0 });
    expect(readCompletionRows()).toContain(`water:${DAY}`);
    expect(readNoteRows()).toContainEqual({
      note_key: NOTE_KEY,
      note: "Після прогулянки",
    });
  });
});

it("undoes a habit deletion in SQLite with its place, completion and note", async () => {
  openHabits();
  await act(async () => {
    fireEvent.press(
      screen.getByRole("button", { name: "Видалити Випити воду" }),
    );
  });
  expect(screen.queryByText("Випити воду")).toBeNull();
  expect(screen.getByText("Видалено звичку «Випити воду»")).toBeTruthy();
  await waitFor(() => {
    expect(readHabitRows()).toEqual([{ id: "reading", archived: 0 }]);
    expect(readCompletionRows()).toEqual([`reading:${DAY}`]);
    expect(readNoteRows()).toEqual([
      { note_key: KEEP_NOTE_KEY, note: "Пʼять сторінок" },
    ]);
  });

  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: "Повернути" }));
  });

  expect(screen.getByText("Випити воду")).toBeTruthy();
  await waitFor(() => {
    expect(readHabitRows()).toEqual([
      { id: "reading", archived: 0 },
      { id: "water", archived: 0 },
    ]);
    const order = db
      .prepare("SELECT order_json FROM routine_habit_order WHERE user_id = ?")
      .pluck()
      .get(USER_ID);
    expect(order).toBe(JSON.stringify(["reading", "water"]));
    expect(readCompletionRows()).toEqual([`reading:${DAY}`, `water:${DAY}`]);
    expect(readNoteRows()).toEqual([
      { note_key: KEEP_NOTE_KEY, note: "Пʼять сторінок" },
      { note_key: NOTE_KEY, note: "Після прогулянки" },
    ]);
  });
});
