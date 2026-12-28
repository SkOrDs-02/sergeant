// @vitest-environment jsdom
/** Status: Active. Відновлення запису журналу після виходу на хаб. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useDailyLog } from "./useDailyLog";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite";
import {
  afterFizrukWrites,
  registerFizrukDualWriteContext,
} from "../lib/sqliteWriter/index";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "../lib/sqliteReader";

let owner: string;
let db: TestSqliteHandle;
let teardown: () => void;
const sleepHours = () =>
  getCachedFizrukSqliteState()
    .dailyLog.map((m) => m.sleepHours)
    .sort();
const drain = async () => {
  await afterFizrukWrites(() => {});
};
beforeEach(async () => {
  owner = "user-a";
  db = await createTestSqlite();
  let tick = 0;
  teardown = registerFizrukDualWriteContext({
    getMigrationClient: async () => db.client,
    getUserId: () => owner,
    getNow: () => new Date(1800000000000 + tick++).toISOString(),
  });
});
afterEach(() => {
  teardown();
  clearFizrukSqliteCache();
  db.close();
});

it.each([false, true])(
  "зберігає новий запис після повернення попереднього, вихід на хаб %s",
  async (leave) => {
    const first = renderHook(() => useDailyLog());
    await act(async () => {
      first.result.current.addEntry({ sleepHours: 6 });
      await drain();
    });
    expect(sleepHours()).toEqual([6]);
    const snapshot = first.result.current.entries[0]!;
    const restore = first.result.current.restoreEntry;
    await act(async () => {
      first.result.current.deleteEntry(snapshot.id);
      await drain();
    });
    expect(sleepHours()).toEqual([]);
    if (leave) first.unmount();
    const second = renderHook(() => useDailyLog());
    await act(async () => {
      second.result.current.addEntry({ sleepHours: 8 });
      await drain();
    });
    expect(sleepHours()).toEqual([8]);
    await act(async () => {
      restore(snapshot);
      await drain();
    });
    expect(sleepHours()).toEqual([6, 8]);
  },
);

it.each(["immediate", "switched", "during-write", "updated"])(
  "повернення з хаба (%s)",
  async (mode) => {
    const first = renderHook(() => useDailyLog());
    await act(async () => {
      first.result.current.addEntry({ sleepHours: 6 });
      await drain();
    });
    const snapshot = first.result.current.entries[0]!;
    const restore = first.result.current.restoreEntry;
    act(() => first.result.current.deleteEntry(snapshot.id));
    first.unmount();
    if (mode === "updated") {
      await drain();
      const second = renderHook(() => useDailyLog());
      await act(async () => {
        second.result.current.restoreEntry({ ...snapshot, sleepHours: 7 });
        await drain();
      });
      second.unmount();
    }
    if (mode === "switched") {
      await drain();
      owner = "user-b";
    }
    restore(snapshot);
    if (mode === "during-write") owner = "user-b";
    await drain();
    if (mode === "updated") expect(sleepHours()).toEqual([7]);
    else if (mode === "immediate") expect(sleepHours()).toEqual([6]);
    else expect(sleepHours()).toEqual([]);
  },
);
