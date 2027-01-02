/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Гість → акаунт без reload: `prepareRoutineReadPathForUser` скидає модульний
 * read-path гостя (кеш, «диск прочитано», незастосований патч, touched, boot,
 * рішення read-boot). Для гонки затримуємо відповідь SQLite.
 */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  __resetSqliteReadBootForTests,
  prepareRoutineReadPathForUser,
} from "./sqliteReadBoot";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
  isRoutineStateDiskLoaded,
  noteColdPrefChoice,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
  seedRoutineColdPatch,
  setCachedSqliteCompletions,
  setCachedSqliteRoutineState,
} from "./sqliteReader";
import {
  __resetRoutineReadBootStateForTests,
  isRoutineReadBootPending,
  markRoutineReadBootStarted,
  settleRoutineReadBoot,
} from "./readBootState";
import { dropTouchedFromPatch } from "./coldPatchTouched";
import { emptyColdPatch } from "./sqliteColdMerge";
import { refreshAfterReplay } from "./sqliteWriter/replayRefresh";

function routineClient(
  habitId: string,
  done?: Promise<void>,
): SqliteMigrationClient {
  return {
    exec: vi.fn(),
    run: vi.fn(),
    async all<R extends Record<string, unknown>>(sql: string): Promise<R[]> {
      await done;
      const rows = sql.includes("FROM routine_habits")
        ? [{ id: habitId, name: habitId, tag_ids_json: "[]" }]
        : sql.includes("FROM routine_entries")
          ? [{ id: `${habitId}:2027-01-02` }]
          : [];
      return rows as unknown as R[];
    },
  };
}

afterEach(() => {
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  __resetRoutineReadBootStateForTests();
  __resetSqliteReadBootForTests();
});

describe("prepareRoutineReadPathForUser", () => {
  it("перший користувач і той самий id: нічого не скидає", () => {
    expect(prepareRoutineReadPathForUser("local-anon")).toBe(false);
    __setRoutineSqliteStateCacheForTests({ habitOrder: ["a"] });
    expect(prepareRoutineReadPathForUser("local-anon")).toBe(false);
    expect(isRoutineStateDiskLoaded()).toBe(true);
    expect(getCachedSqliteRoutineState().habitOrder).toEqual(["a"]);
  });

  it("інший id: кеш гостя, прапор диска, патч і touched скинуто, read-boot знову очікується", () => {
    prepareRoutineReadPathForUser("local-anon");
    __setRoutineSqliteStateCacheForTests({ habitOrder: ["a"] });
    // Після читання диска гість змінив pref: touched тримає ключ.
    noteColdPrefChoice("showFizrukInCalendar", false);
    markRoutineReadBootStarted();
    settleRoutineReadBoot();
    expect(isRoutineReadBootPending()).toBe(false);

    expect(prepareRoutineReadPathForUser("acct-1")).toBe(true);

    expect(isRoutineStateDiskLoaded()).toBe(false);
    expect(getCachedSqliteRoutineState().habitOrder).toEqual([]);
    expect(getCachedSqliteRoutineState().refreshedAt).toBeNull();
    expect(isRoutineReadBootPending()).toBe(true);
    // touched гостя не глушить намір, що прийде під акаунтом.
    const patch = {
      ...emptyColdPatch(),
      prefs: { showFizrukInCalendar: true },
    };
    expect(dropTouchedFromPatch(patch).prefs).toEqual(patch.prefs);
  });

  it("незастосований холодний патч гостя не переходить на акаунт", () => {
    prepareRoutineReadPathForUser("local-anon");
    clearSqliteRoutineStateCache();
    noteColdPrefChoice("routineRemindersEnabled", true);
    setCachedSqliteRoutineState({
      habits: [],
      tags: [],
      categories: [],
      prefs: { routineRemindersEnabled: true },
      habitOrder: ["g1"],
      completionNotes: {},
      skips: {},
    });
    prepareRoutineReadPathForUser("acct-1");
    // Диск не прочитано, а патча більше немає: seed порожнього патча нічого не накладає.
    expect(seedRoutineColdPatch(emptyColdPatch())).toBe(false);
    expect(getCachedSqliteRoutineState().habitOrder).toEqual([]);
  });

  it.each([
    "холодний",
    "оптимістичний",
    "прочитаний",
    "повторний вхід гостя",
  ] as const)(
    "після переходу в акаунт відкидає пізню відповідь гостя (%s кеш)",
    async (mode) => {
      prepareRoutineReadPathForUser("local-anon");
      const guest = routineClient("guest");
      await refreshSqliteRoutineState(guest, "local-anon");
      await refreshSqliteCompletions(guest, "local-anon");

      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      const delayedGuest = routineClient("guest", waiting);
      const state = { published: true };
      const completions = { published: true };
      const oldState = refreshSqliteRoutineState(
        delayedGuest,
        "local-anon",
        state,
      );
      const oldCompletions = refreshSqliteCompletions(
        delayedGuest,
        "local-anon",
        completions,
      );

      prepareRoutineReadPathForUser("acct-1");
      const account = routineClient("account");
      const currentUser =
        mode === "повторний вхід гостя" ? "local-anon" : "acct-1";
      if (mode === "повторний вхід гостя") {
        prepareRoutineReadPathForUser(currentUser);
      }
      if (mode === "прочитаний") {
        await refreshSqliteRoutineState(account, "acct-1");
        await refreshSqliteCompletions(account, "acct-1");
      } else if (mode === "оптимістичний") {
        const {
          habits,
          tags,
          categories,
          prefs,
          habitOrder,
          completionNotes,
          skips,
        } = getCachedSqliteRoutineState();
        setCachedSqliteRoutineState({
          habits,
          tags,
          categories,
          prefs,
          habitOrder,
          completionNotes,
          skips,
        });
        setCachedSqliteCompletions({ account: ["2027-01-02"] });
      }

      const currentState = getCachedSqliteRoutineState();
      const currentCompletions = getCachedSqliteCompletions();
      release();
      await Promise.all([oldState, oldCompletions]);
      expect.soft(getCachedSqliteRoutineState()).toBe(currentState);
      expect.soft(getCachedSqliteCompletions()).toBe(currentCompletions);
      expect.soft(state.published).toBe(false);
      expect.soft(completions.published).toBe(false);

      await refreshSqliteRoutineState(account, currentUser);
      await refreshSqliteCompletions(account, currentUser);
      expect(
        getCachedSqliteRoutineState().habits.map((habit) => habit.id),
      ).toEqual(["account"]);
      expect(getCachedSqliteCompletions().completions).toEqual({
        account: ["2027-01-02"],
      });
    },
  );

  it("не запускає повторне читання гостя після переходу в акаунт", async () => {
    prepareRoutineReadPathForUser("local-anon");
    prepareRoutineReadPathForUser("acct-1");
    const guest = routineClient("guest");
    const sql = vi.spyOn(guest, "all");
    const state = { published: true };
    const completions = { published: true };
    await refreshSqliteRoutineState(guest, "local-anon", state);
    await refreshSqliteCompletions(guest, "local-anon", completions);
    expect.soft(state.published).toBe(false);
    expect.soft(completions.published).toBe(false);
    expect.soft(sql).not.toHaveBeenCalled();
    expect(getCachedSqliteRoutineState().refreshedAt).toBeNull();
    expect(getCachedSqliteCompletions().refreshedAt).toBeNull();
  });

  it("реплей гостя, який чекав відкриття SQLite, не поновлює читання після входу", async () => {
    prepareRoutineReadPathForUser("local-anon");
    let release!: (client: SqliteMigrationClient) => void;
    const opening = new Promise<SqliteMigrationClient>((resolve) => {
      release = resolve;
    });
    const getMigrationClient = vi.fn(() => opening);
    const ctx = {
      getUserId: () => "local-anon",
      getMigrationClient,
      getNow: () => "2027-01-02T10:00:00.000Z",
    };
    const replay = refreshAfterReplay(ctx);
    prepareRoutineReadPathForUser("acct-1");
    const guest = routineClient("guest");
    const sql = vi.spyOn(guest, "all");
    release(guest);
    await replay;
    await refreshAfterReplay(ctx);
    expect(getMigrationClient).toHaveBeenCalledTimes(1);
    expect(sql).not.toHaveBeenCalled();
    expect(getCachedSqliteRoutineState().refreshedAt).toBeNull();
    expect(getCachedSqliteCompletions().refreshedAt).toBeNull();
  });
});
