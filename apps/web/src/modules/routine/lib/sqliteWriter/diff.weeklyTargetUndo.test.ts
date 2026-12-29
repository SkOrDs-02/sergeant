// @vitest-environment jsdom
/** Status: Active. Відновлення тижневої цілі звички після скасування дії чату. */
import { defaultRoutineState } from "@sergeant/routine-domain";
import { expect, it, vi } from "vitest";

import { handleRoutineAction } from "../../../../core/lib/chatActions/routineActions";
import { loadRoutineState } from "../routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteRoutineState,
} from "../sqliteReader";
import { createTestSqlite } from "./__tests__/testSqlite";
import {
  __clearRoutineDualWriteContextForTests,
  applyRoutineDualWriteOps,
  diffRoutineDualWriteOps,
  registerRoutineDualWriteContext,
  routineDualWriteIdle,
} from "./index";

it.each([
  { change: "adding", scheduledTarget: [] },
  { change: "replacing", scheduledTarget: [{ from: "2026-04-27", target: 4 }] },
])(
  "undoing $change a scheduled weekly target restores the original history in SQLite",
  async ({ scheduledTarget }) => {
    const db = await createTestSqlite();
    const userId = "routine-undo-user";
    const habitId = "h1";
    const originalTarget = { from: "2026-04-06", target: 3 };
    const originalHistory = [originalTarget, ...scheduledTarget];
    const original = defaultRoutineState();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-22T12:00:00"));
    try {
      const seed = {
        ...original,
        habits: [
          {
            id: habitId,
            name: "Прогулянка",
            recurrence: "flexible" as const,
            emoji: "check",
            startDate: "2026-04-06",
            timeOfDay: "07:00",
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            weeklyTargetHistory: originalHistory,
          },
        ],
        habitOrder: [habitId],
      };
      await applyRoutineDualWriteOps(
        db.client,
        diffRoutineDualWriteOps(original, seed),
        { userId, clientTs: "2026-04-06T07:00:00.000Z" },
      );

      const readHistory = async () => {
        const [row] = await db.client.all<{
          weekly_target_history_json: string;
        }>(
          "SELECT weekly_target_history_json FROM routine_habits WHERE id = ? AND user_id = ?",
          [habitId, userId],
        );
        return row && JSON.parse(row.weekly_target_history_json);
      };
      expect(await readHistory()).toEqual(originalHistory);
      await refreshSqliteRoutineState(db.client, userId);
      registerRoutineDualWriteContext({
        getUserId: () => userId,
        getMigrationClient: async () => db.client,
        getNow: () => new Date().toISOString(),
      });
      await routineDualWriteIdle();

      const edit = handleRoutineAction({
        name: "edit_habit",
        input: { habit_id: habitId, weekly_target: 5 },
      });
      if (typeof edit !== "object" || !edit?.undo) {
        throw new Error("Очікували дію зі скасуванням");
      }
      expect(await edit.confirm).toBe(true);
      expect(await readHistory()).toEqual([
        originalTarget,
        { from: "2026-04-27", target: 5 },
      ]);

      edit.undo();
      expect(loadRoutineState().habits.at(0)?.weeklyTargetHistory).toEqual(
        originalHistory,
      );
      await routineDualWriteIdle();
      expect(await readHistory()).toEqual(originalHistory);
      clearSqliteRoutineStateCache();
      await refreshSqliteRoutineState(db.client, userId);
      expect(loadRoutineState().habits.at(0)?.weeklyTargetHistory).toEqual(
        originalHistory,
      );
    } finally {
      await routineDualWriteIdle();
      __clearRoutineDualWriteContextForTests();
      clearSqliteRoutineStateCache();
      clearSqliteCompletionsCache();
      localStorage.clear();
      vi.useRealTimers();
      db.close();
    }
  },
);
