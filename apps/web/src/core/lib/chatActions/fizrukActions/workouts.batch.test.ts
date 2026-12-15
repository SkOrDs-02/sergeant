// @vitest-environment jsdom
/**
 * Кілька записів Фізрука в одному ході чату (аналог data-22 для Їжі).
 * `executeActions` виконує sync-дії батча підряд в одному тіку, а warm-кеш
 * Фізрука оновлюється лише після асинхронного apply черги dual-write. Без
 * накладки чат-записів виклик N+1 не бачив тренування виклику N: два
 * `log_set` без активного тренування заводили два тренування, а другий
 * `start_workout` не помічав першого.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";

import {
  __clearFizrukDualWriteContextForTests,
  registerFizrukDualWriteContext,
} from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../../../../modules/fizruk/lib/sqliteWriter/__tests__/testSqlite";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import { readFizrukWorkouts } from "./shared";
import { finishWorkout, logSet, startWorkout } from "./workouts";

const enqueueMock = enqueueOutboxUpsert as unknown as ReturnType<typeof vi.fn>;

type OutboxInput = { table: string; row: Record<string, unknown> };

let handle: TestSqliteHandle;

beforeEach(async () => {
  handle = await createTestSqlite();
  enqueueMock.mockClear();
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
  localStorage.clear();
  registerFizrukDualWriteContext({
    getUserId: () => "user-1",
    getMigrationClient: async () => handle.client,
    getNow: () => "2026-05-01T10:00:00.000Z",
    logger: () => {},
  });
});

afterEach(() => {
  __clearFizrukDualWriteContextForTests();
  clearFizrukSqliteCache();
  handle.close();
  localStorage.clear();
});

function outbox(table: string): OutboxInput[] {
  return enqueueMock.mock.calls
    .map(([, input]) => input as OutboxInput)
    .filter((o) => o.table === table);
}

async function settledItems(n: number): Promise<OutboxInput[]> {
  await vi.waitFor(
    () =>
      expect(outbox("fizruk_workout_items").length).toBeGreaterThanOrEqual(n),
    { timeout: 5000 },
  );
  return outbox("fizruk_workout_items");
}

const workoutIds = (rows: OutboxInput[]): Set<string> =>
  new Set(rows.map((r) => String(r.row["workout_id"] ?? r.row["id"])));

describe("кілька записів Фізрука в одному ході", () => {
  it("два log_set без активного тренування лягають в одне тренування", async () => {
    const first = logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", reps: 5, weight_kg: 100 },
    });
    const second = logSet({
      name: "log_set",
      input: { exercise_name: "Присідання", reps: 8, weight_kg: 80 },
    });
    expect(first).toContain("Нове тренування розпочато");
    expect(second).not.toContain("Нове тренування розпочато");
    const items = await settledItems(2);
    expect(workoutIds(items).size).toBe(1);
    expect(workoutIds(outbox("fizruk_workouts")).size).toBe(1);
  });

  it("другий start_workout у тому ж ході бачить перше тренування", async () => {
    const first = startWorkout({ name: "start_workout", input: {} });
    const second = startWorkout({ name: "start_workout", input: {} });
    expect(first).toContain("Тренування розпочато");
    expect(second).toContain("Вже є активне тренування");
    // Дочекатись запису, щоб хвіст черги не влучив у БД наступного тесту.
    await vi.waitFor(
      () => expect(outbox("fizruk_workouts").length).toBeGreaterThan(0),
      { timeout: 5000 },
    );
    expect(workoutIds(outbox("fizruk_workouts")).size).toBe(1);
  });

  it("start_workout і log_set одного ходу: підхід іде в щойно розпочате тренування", async () => {
    const started = String(startWorkout({ name: "start_workout", input: {} }));
    const wid = /id:(w_[^)]+)/.exec(started)?.[1];
    const logged = logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", reps: 5, weight_kg: 100 },
    });
    expect(logged).not.toContain("Нове тренування розпочато");
    const items = await settledItems(1);
    expect([...workoutIds(items)]).toEqual([wid]);
  });

  it("log_set і finish_workout одного ходу завершують те саме тренування", async () => {
    logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", reps: 5, weight_kg: 100 },
    });
    const finished = finishWorkout({ name: "finish_workout", input: {} });
    expect(finished).toContain("підходів: 1");
    await settledItems(1);
    await vi.waitFor(() => {
      const rows = outbox("fizruk_workouts");
      expect(rows.some((r) => r.row["ended_at"])).toBe(true);
    });
  });
});

const queueNotifies = (): number =>
  (globalThis as { __sergeantSqliteRefreshCounts?: Record<string, number> })
    .__sergeantSqliteRefreshCounts?.["fizruk"] ?? 0;

describe("накладка чат-записів не переживає свій запис", () => {
  it("запис, що вийшов зі skipped, не лишає тренування-привида в наступній дії", async () => {
    __clearFizrukDualWriteContextForTests();
    registerFizrukDualWriteContext({
      getUserId: () => "user-1",
      getMigrationClient: async () => {
        throw new Error("sqlite недоступна");
      },
      getNow: () => "2026-05-01T10:00:00.000Z",
      logger: () => {},
    });
    const before = queueNotifies();
    expect(
      logSet({
        name: "log_set",
        input: { exercise_name: "Станова тяга", reps: 5, weight_kg: 100 },
      }),
    ).toContain("Нове тренування розпочато");
    expect(readFizrukWorkouts()).toHaveLength(1);
    await vi.waitFor(() => expect(queueNotifies()).toBeGreaterThan(before), {
      timeout: 5000,
    });
    expect(readFizrukWorkouts()).toEqual([]);
    expect(finishWorkout({ name: "finish_workout", input: {} })).not.toContain(
      "завершено",
    );
  });

  it("оновлення кешу скидає накладку", async () => {
    const before = queueNotifies();
    logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", reps: 5, weight_kg: 100 },
    });
    expect(readFizrukWorkouts()).toHaveLength(1);
    __setFizrukSqliteCacheForTests({});
    expect(readFizrukWorkouts()).toEqual([]);
    await vi.waitFor(() => expect(queueNotifies()).toBeGreaterThan(before), {
      timeout: 5000,
    });
  });
});
