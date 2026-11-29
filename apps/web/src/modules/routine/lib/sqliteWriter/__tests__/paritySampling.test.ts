/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Проба паритету не біжить після кожного запису (9 повних SELECT-ів на тап,
 * усередині вікна локального запису): перший застосований запис сесії й далі
 * кожен N-й, уже поза вікном.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { defaultRoutineState } from "@sergeant/routine-domain";

const probeMock = vi.fn();
vi.mock("../parity.js", () => ({
  probeRoutineParity: (...args: unknown[]) => probeMock(...args),
}));
vi.mock("../adapter.js", () => ({
  applyRoutineDualWriteOps: async () => ({ applied: 1, errored: 0 }),
}));

import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "../../sqliteReader.js";
import {
  PARITY_SAMPLE_EVERY,
  __clearRoutineDualWriteContextForTests,
  __resetRoutineParitySamplingForTests,
  dualWriteRoutineState,
  registerRoutineDualWriteContext,
} from "../index.js";

const CLIENT = {
  exec: () => {},
  run: () => {},
  all: () => [],
} as never as SqliteMigrationClient;

beforeEach(() => {
  probeMock.mockReset().mockResolvedValue({ result: "match", details: {} });
  __clearRoutineDualWriteContextForTests();
  __resetRoutineParitySamplingForTests();
  // Проба біжить лише після читання диска.
  __setRoutineSqliteStateCacheForTests({});
  registerRoutineDualWriteContext({
    getUserId: () => "u1",
    getMigrationClient: async () => CLIENT,
    getNow: () => "2026-11-29T00:00:00.000Z",
  });
});

function stateWith(n: number) {
  return {
    ...defaultRoutineState(),
    habits: [{ id: `h${n}`, name: `h${n}` }],
    habitOrder: [`h${n}`],
  } as never;
}

describe("семплінг проби паритету", () => {
  it("перший запис сесії й кожен N-й, решта без проби", async () => {
    const total = PARITY_SAMPLE_EVERY * 2;
    for (let i = 1; i <= total; i += 1) {
      await dualWriteRoutineState(stateWith(i - 1), stateWith(i));
    }
    // 1-й, N-й, 2N-й
    expect(probeMock).toHaveBeenCalledTimes(3);
  });

  it("поки диск не прочитано, проба не біжить (кеш неповний, mismatch хибний)", async () => {
    clearSqliteRoutineStateCache();
    await dualWriteRoutineState(stateWith(0), stateWith(1));
    expect(probeMock).not.toHaveBeenCalled();
  });
});
