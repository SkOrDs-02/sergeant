/** Status: Active. Межа року й запис обраного дня в мобільному календарі. */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import Database from "better-sqlite3";

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { defaultRoutineState } from "@sergeant/routine-domain";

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
import { Calendar } from "./index";

const USER_ID = "routine-test-user";

let db: ReturnType<typeof Database>;
let unregisterWriter: () => void;

beforeEach(async () => {
  jest.useFakeTimers({
    doNotFake: ["nextTick", "queueMicrotask", "setImmediate", "clearImmediate"],
  });
  jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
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
  unregisterWriter = registerRoutineDualWriteContext({
    getUserId: () => USER_ID,
    getMigrationClient: async () => client,
    getNow: () => new Date().toISOString(),
  });
  const empty = defaultRoutineState();
  const seeded = await dualWriteRoutineState(empty, {
    ...empty,
    habits: [{ id: "water", name: "Випити воду", recurrence: "daily" }],
    habitOrder: ["water"],
    prefs: {
      ...empty.prefs,
      showFizrukInCalendar: false,
      showFinykSubscriptionsInCalendar: false,
    },
  });
  expect(seeded).toMatchObject({ status: "applied", result: { errored: 0 } });
  await refreshSqliteRoutineState(client, USER_ID);
  await refreshSqliteCompletions(client, USER_ID);
});

afterEach(() => {
  cleanup();
  unregisterWriter?.();
  db?.close();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  jest.useRealTimers();
});

it("writes the selected December day after navigating from January and back", async () => {
  render(<Calendar />);
  fireEvent.press(screen.getByLabelText("Місяць"));
  expect(screen.getByLabelText("Обрати день 2027-01-01")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Попередній місяць"));
  expect(screen.getByLabelText("Обрати день 2026-12-31")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Наступний місяць"));
  expect(screen.getByLabelText("Обрати день 2027-01-01")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("Попередній місяць"));
  fireEvent.press(screen.getByLabelText("Обрати день 2026-12-31"));
  await act(async () => {
    fireEvent.press(screen.getByRole("checkbox", { name: "Випити воду" }));
  });
  expect(
    screen.getByRole("checkbox", { name: "Випити воду", checked: true }),
  ).toBeTruthy();
  await waitFor(() => {
    const completions = db
      .prepare(
        `SELECT id FROM routine_entries
         WHERE user_id = ? AND deleted_at IS NULL`,
      )
      .pluck()
      .all(USER_ID);
    expect(completions).toEqual(["water:2026-12-31"]);
  });
});

it("writes the new local day after returning to today across midnight", async () => {
  jest.setSystemTime(new Date(2026, 11, 31, 23, 59));
  render(<Calendar />);
  fireEvent.press(screen.getByLabelText("Місяць"));
  jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
  fireEvent.press(screen.getByLabelText("Перейти на сьогодні"));

  await act(async () => {
    fireEvent.press(screen.getByRole("checkbox", { name: "Випити воду" }));
  });
  await waitFor(() => {
    const completions = db
      .prepare(
        `SELECT id FROM routine_entries
         WHERE user_id = ? AND deleted_at IS NULL`,
      )
      .pluck()
      .all(USER_ID);
    expect(completions).toEqual(["water:2027-01-01"]);
  });
});
