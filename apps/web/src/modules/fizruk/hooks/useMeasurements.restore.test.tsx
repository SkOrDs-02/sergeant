// @vitest-environment jsdom
/** Status: Active. Відновлення заміру після виходу на хаб. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useMeasurements } from "./useMeasurements";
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
const waists = () =>
  getCachedFizrukSqliteState()
    .measurements.map((m) => m.waistCm)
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
  "зберігає новий замір після повернення попереднього, вихід на хаб %s",
  async (leave) => {
    const first = renderHook(() => useMeasurements());
    await act(async () => {
      first.result.current.addEntry({ waistCm: 81 });
      await drain();
    });
    expect(waists()).toEqual([81]);
    const snapshot = first.result.current.entries[0]!;
    const restore = first.result.current.restoreEntry;
    await act(async () => {
      first.result.current.deleteEntry(snapshot.id);
      await drain();
    });
    expect(waists()).toEqual([]);
    if (leave) first.unmount();
    const second = renderHook(() => useMeasurements());
    await act(async () => {
      second.result.current.addEntry({ waistCm: 92 });
      await drain();
    });
    expect(waists()).toEqual([92]);
    await act(async () => {
      restore(snapshot);
      await drain();
    });
    expect(waists()).toEqual([81, 92]);
  },
);

it.each(["immediate", "switched", "during-write", "updated"])(
  "повернення з хаба (%s)",
  async (mode) => {
    const first = renderHook(() => useMeasurements());
    await act(async () => {
      first.result.current.addEntry({ waistCm: 81 });
      await drain();
    });
    const snapshot = first.result.current.entries[0]!;
    const restore = first.result.current.restoreEntry;
    act(() => first.result.current.deleteEntry(snapshot.id));
    first.unmount();
    if (mode === "updated") {
      await drain();
      const second = renderHook(() => useMeasurements());
      await act(async () => {
        second.result.current.restoreEntry({ ...snapshot, waistCm: 89 });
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
    if (mode === "updated") expect(waists()).toEqual([89]);
    else if (mode === "immediate") expect(waists()).toEqual([81]);
    else expect(waists()).toEqual([]);
  },
);
