/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Гість → акаунт без reload: `prepareRoutineReadPathForUser` скидає модульний
 * read-path гостя (кеш, «диск прочитано», незастосований патч, touched, boot,
 * рішення read-boot). Реальний reader, без моків SQLite.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  __resetSqliteReadBootForTests,
  prepareRoutineReadPathForUser,
} from "./sqliteReadBoot";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteRoutineState,
  isRoutineStateDiskLoaded,
  noteColdPrefChoice,
  seedRoutineColdPatch,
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
});
