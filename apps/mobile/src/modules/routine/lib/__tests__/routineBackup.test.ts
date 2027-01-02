/**
 * Mobile Routine — backup payload helper tests.
 */

const mockLoadRoutineState = jest.fn();
const mockRestoreRoutineSqliteState = jest.fn();

jest.mock("../routineStore", () => ({
  loadRoutineState: () => mockLoadRoutineState(),
}));

jest.mock("../sqliteWriter", () => ({
  restoreRoutineSqliteState: (state: unknown) =>
    mockRestoreRoutineSqliteState(state),
}));

import {
  ROUTINE_SCHEMA_VERSION,
  defaultRoutineState,
} from "@sergeant/routine-domain";

import {
  ROUTINE_BACKUP_KIND,
  applyRoutineBackupPayload,
  buildRoutineBackupPayload,
} from "../routineBackup";

beforeEach(() => {
  mockLoadRoutineState.mockReset();
  mockRestoreRoutineSqliteState.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("routineBackup", () => {
  it("builds a serializable backup wrapper around the loaded routine state", () => {
    const state = defaultRoutineState();
    mockLoadRoutineState.mockReturnValue(state);
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-05-04T12:13:14.000Z"));

    expect(buildRoutineBackupPayload()).toEqual({
      kind: ROUTINE_BACKUP_KIND,
      schemaVersion: ROUTINE_SCHEMA_VERSION,
      exportedAt: "2026-05-04T12:13:14.000Z",
      data: state,
    });
  });

  it("normalizes and saves a valid backup payload", async () => {
    const state = {
      ...defaultRoutineState(),
      habits: [
        {
          id: "h-water",
          name: "Вода",
          emoji: "💧",
          recurrence: "daily",
          archived: false,
          tagIds: [],
          categoryId: null,
          reminderTimes: [],
        },
      ],
      // Deliberately empty; `ensureHabitOrder` should restore the habit id.
      habitOrder: [],
    };

    await applyRoutineBackupPayload({
      kind: ROUTINE_BACKUP_KIND,
      schemaVersion: ROUTINE_SCHEMA_VERSION,
      exportedAt: "2026-05-04T12:13:14.000Z",
      data: state,
    });

    expect(mockRestoreRoutineSqliteState).toHaveBeenCalledTimes(1);
    expect(mockRestoreRoutineSqliteState.mock.calls[0]![0]).toMatchObject({
      habits: [{ id: "h-water" }],
      habitOrder: ["h-water"],
    });
  });

  it("rejects malformed backup wrappers before saving", async () => {
    await expect(
      applyRoutineBackupPayload({ kind: "wrong", data: {} }),
    ).rejects.toThrow("Некоректний файл резервної копії Рутини.");
    expect(mockRestoreRoutineSqliteState).not.toHaveBeenCalled();
  });

  it("surfaces failure to restore local storage", async () => {
    mockRestoreRoutineSqliteState.mockRejectedValueOnce(new Error("SQLite"));

    await expect(
      applyRoutineBackupPayload({
        kind: ROUTINE_BACKUP_KIND,
        data: defaultRoutineState(),
      }),
    ).rejects.toThrow("Не вдалося записати дані після імпорту");
  });
});
