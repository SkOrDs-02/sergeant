// Status: Active.
import { act, renderHook } from "@testing-library/react-native";
import Database from "better-sqlite3";
import { STORAGE_KEYS } from "@sergeant/shared";
import { _getMMKVInstance } from "@/lib/storage";
import {
  migrateFizruk,
  type SqliteMigrationClient,
} from "../../lib/clientMigrate";
import {
  isFizrukDualWriteRegistered,
  triggerFizrukDualWrite,
} from "../../lib/sqliteWriter";
import { applyFizrukDualWriteOps } from "../../lib/sqliteWriter/adapter";
import { diffFizrukDualWriteOps } from "../../lib/sqliteWriter/diff";
import {
  __resetFizrukSqliteReadGateForTests,
  notifyFizrukSqliteCacheRefresh,
} from "../../lib/sqliteReadGate";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
  refreshFizrukSqliteState,
} from "../../lib/sqliteReader";
import { useCustomExercises } from "../useCustomExercises";

jest.mock("../../lib/sqliteWriter", () => ({
  ...jest.requireActual<typeof import("../../lib/sqliteWriter")>(
    "../../lib/sqliteWriter",
  ),
  isFizrukDualWriteRegistered: jest.fn(),
  triggerFizrukDualWrite: jest.fn(),
}));

jest.mock("@/core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: jest.fn().mockResolvedValue(undefined),
}));

const trigger = jest.mocked(triggerFizrukDualWrite);
const registered = jest.mocked(isFizrukDualWriteRegistered);
const original = {
  id: "custom-step-up",
  name: { uk: "Крок на платформу", en: "Step-up" },
  primaryGroup: "legs",
  muscles: { primary: ["quads"], secondary: ["glutes"] },
  aliases: ["step-up"],
  _custom: true,
};

function appliedOps() {
  return trigger.mock.calls.flatMap(([prev, next]) =>
    diffFizrukDualWriteOps(prev, next),
  );
}

function refreshCache(
  customExercises: ReturnType<
    typeof getCachedFizrukSqliteState
  >["customExercises"],
) {
  act(() => {
    __setFizrukSqliteCacheForTests({ customExercises });
    notifyFizrukSqliteCacheRefresh();
  });
}

beforeEach(() => {
  trigger.mockReset();
  registered.mockReturnValue(true);
  clearFizrukSqliteCache();
  __resetFizrukSqliteReadGateForTests();
});

describe("useCustomExercises", () => {
  it("waits for a warm SQLite cache before rendering saved exercises", () => {
    const { result } = renderHook(() => useCustomExercises());
    const cold = result.current.exercises;
    act(() => notifyFizrukSqliteCacheRefresh());
    expect(result.current.exercises).toBe(cold);

    refreshCache([original]);
    expect(result.current.exercises).toEqual([
      {
        id: original.id,
        nameUk: original.name.uk,
        primaryGroup: "legs",
        musclesPrimary: ["quads"],
        musclesSecondary: ["glutes"],
      },
    ]);
    expect(trigger).not.toHaveBeenCalled();
  });

  it("keeps the same state for unknown ids and an already empty list", () => {
    const { result } = renderHook(() => useCustomExercises());
    const before = result.current.exercises;
    act(() => {
      expect(
        result.current.update("missing", { nameUk: "Нова назва" }),
      ).toBeNull();
      result.current.remove("missing");
      result.current.clear();
    });
    expect(result.current.exercises).toBe(before);
    expect(trigger).not.toHaveBeenCalled();
  });

  it("emits a delete for an exercise added before the next SQLite refresh", () => {
    refreshCache([]);
    const { result } = renderHook(() => useCustomExercises());
    act(() => {
      const added = result.current.add({ nameUk: "Стрибок" });
      expect(added.id).toMatch(/^cex_/);
      result.current.remove(added.id);
    });
    expect(result.current.exercises).toEqual([]);
    expect(appliedOps().map(({ kind }) => kind)).toEqual([
      "custom-exercise-upsert",
      "custom-exercise-delete",
    ]);
  });

  it("uses an empty starting snapshot before the write context registers", () => {
    registered.mockReturnValue(false);
    const { result } = renderHook(() => useCustomExercises());
    act(() => {
      result.current.add({ id: "before-boot", nameUk: "Підтягування" });
    });
    expect(appliedOps()).toEqual([
      {
        kind: "custom-exercise-upsert",
        exercise: expect.objectContaining({
          id: "before-boot",
          name: { uk: "Підтягування" },
        }),
      },
    ]);
  });

  it("round-trips type and notes through SQLite alongside a sparse legacy exercise", async () => {
    const { result } = renderHook(() => useCustomExercises());
    const draft = {
      id: "wall-sit",
      nameUk: "Стілець біля стіни",
      primaryGroup: "legs",
      musclesPrimary: ["quads"],
      musclesSecondary: ["glutes"],
      type: "time" as const,
      notes: "Тримати спину рівно",
    };
    act(() => {
      expect(result.current.add(draft)).toEqual(draft);
    });
    const db = new Database(":memory:");
    try {
      const client: SqliteMigrationClient = {
        exec: (sql) => {
          db.exec(sql);
        },
        run: (sql, params = []) => {
          db.prepare(sql).run(...params);
        },
        all: <R extends Record<string, unknown>>(
          sql: string,
          params: readonly unknown[] = [],
        ) => db.prepare(sql).all(...params) as R[],
      };
      await migrateFizruk(client);
      const userId = "exercise-test-user";
      await expect(
        applyFizrukDualWriteOps(
          client,
          [
            ...appliedOps(),
            { kind: "custom-exercise-upsert", exercise: { id: "legacy" } },
          ],
          { userId, clientTs: "2026-12-26T12:00:00.000Z" },
        ),
      ).resolves.toMatchObject({
        applied: 2,
        errored: 0,
      });
      await act(async () => {
        await refreshFizrukSqliteState(client, userId);
        notifyFizrukSqliteCacheRefresh();
      });

      expect(result.current.exercises).toHaveLength(2);
      expect(result.current.exercises).toEqual(
        expect.arrayContaining([
          draft,
          {
            id: "legacy",
            nameUk: "",
            primaryGroup: "",
            musclesPrimary: [],
            musclesSecondary: [],
          },
        ]),
      );
    } finally {
      db.close();
    }
  });

  it("updates only the edited exercise and retains its catalogue metadata", () => {
    refreshCache([
      original,
      { id: "other", name: { uk: "Планка" }, primaryGroup: "core" },
    ]);
    const { result } = renderHook(() => useCustomExercises());

    act(() => {
      result.current.update(original.id, {
        nameUk: "Крок на високу платформу",
      });
    });

    expect(appliedOps()).toEqual([
      {
        kind: "custom-exercise-upsert",
        exercise: expect.objectContaining({
          id: original.id,
          name: { uk: "Крок на високу платформу", en: "Step-up" },
          aliases: ["step-up"],
        }),
      },
    ]);
  });

  it("updates the existing id, persists clear, and keeps edits visible when dispatch throws", () => {
    refreshCache([original]);
    const { result } = renderHook(() => useCustomExercises());
    trigger.mockImplementationOnce(() => {
      throw new Error("SQLite unavailable");
    });
    act(() => {
      const updated = result.current.update(original.id, {
        id: "replacement",
        nameUk: "Високий крок",
      });
      expect(updated).toMatchObject({
        id: original.id,
        nameUk: "Високий крок",
      });
    });
    expect(result.current.exercises[0]).toMatchObject({
      id: original.id,
      nameUk: "Високий крок",
    });
    act(() => result.current.clear());
    expect(appliedOps().at(-1)).toEqual({
      kind: "custom-exercise-delete",
      exerciseId: original.id,
    });
    expect(result.current.exercises).toEqual([]);
    expect(
      _getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_CUSTOM_EXERCISES),
    ).toBe(false);
  });
});
