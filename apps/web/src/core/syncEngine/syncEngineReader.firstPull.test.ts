/**
 * Last validated: 2026-11-21
 * Status: Active
 *
 * data-59/60: перший pull на копії без жодного повного pull повторюється
 * з бекофом 2/5/15 с, а фаза для порожніх станів модулів іде
 * `loading` → `failed`; наповнена копія лишається `idle`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, SYNC_CURSOR_EXPIRED_CODE } from "@sergeant/api-client";

vi.mock("./applyPullOp.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./applyPullOp.js")>()),
  applyPullOp: vi.fn().mockResolvedValue("applied"),
}));
vi.mock("./refreshCachesAfterPull.js", () => ({
  refreshCachesAfterPull: vi.fn().mockResolvedValue(undefined),
}));

import {
  createSyncEngineReaderRuntime,
  FIRST_PULL_RETRY_DELAYS_MS,
} from "./syncEngineReader.js";
import {
  __resetInitialPullStateForTests,
  getFirstPullPhase,
  hasCompletedInitialPull,
} from "./initialPullState.js";

/** `seeded`: копія вже пройшла разове відновлення (`replicaBootstrap`). */
function makeClient(seeded: boolean) {
  return {
    all: vi.fn(
      async (_sql: string, params?: readonly unknown[]) =>
        (seeded && String(params?.[0] ?? "").startsWith("replica_bootstrap:")
          ? [{ value_int: 2 }]
          : []) as never[],
    ),
    run: vi.fn(),
    exec: vi.fn(),
  };
}

type ReaderDeps = Parameters<typeof createSyncEngineReaderRuntime>[0];

function makeRuntime(opts: {
  seeded: boolean;
  pull: ReaderDeps["pull"];
  snapshot?: ReaderDeps["snapshot"];
}) {
  const client = makeClient(opts.seeded);
  const timers: { handler: () => void; ms: number }[] = [];
  const clearTimeoutMock = vi.fn();
  const eventTarget = new EventTarget();
  const runtime = createSyncEngineReaderRuntime({
    pull: opts.pull,
    ...(opts.snapshot === undefined ? {} : { snapshot: opts.snapshot }),
    resolveClient: async () => client,
    resolveUserId: async () => "u1",
    originDeviceId: "device-a",
    setInterval: vi.fn(() => "interval"),
    clearInterval: vi.fn(),
    setTimeout: (handler, ms) => {
      timers.push({ handler, ms });
      return timers.length;
    },
    clearTimeout: clearTimeoutMock,
    eventTarget,
    intervalMs: 60_000,
    limit: 100,
  });
  return { runtime, timers, clearTimeoutMock, client, eventTarget };
}

/** Дочекатися, поки тік (і його `.catch`) повністю відпрацює. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => __resetInitialPullStateForTests());
afterEach(() => vi.useRealTimers());

describe("перший pull: бекоф і фаза порожнього стану (data-59/60)", () => {
  it("копія без повного pull: loading, повтори 2/5/15 с, потім failed", async () => {
    expect(FIRST_PULL_RETRY_DELAYS_MS).toEqual([2_000, 5_000, 15_000]);
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValue(new Error("500"));
    const { runtime, timers } = makeRuntime({ seeded: false, pull });

    runtime.start();
    await settle();
    expect(getFirstPullPhase()).toBe("loading");
    expect(timers.map((t) => t.ms)).toEqual([2_000]);

    timers[0]!.handler();
    await settle();
    expect(timers.map((t) => t.ms)).toEqual([2_000, 5_000]);
    expect(getFirstPullPhase()).toBe("loading");

    timers[1]!.handler();
    await settle();
    expect(timers.map((t) => t.ms)).toEqual([2_000, 5_000, 15_000]);

    timers[2]!.handler();
    await settle();
    // Після останнього повтору — чесна помилка, нових таймерів немає.
    expect(getFirstPullPhase()).toBe("failed");
    expect(timers).toHaveLength(3);
    expect(pull).toHaveBeenCalledTimes(4);
  });

  it("«Ще раз» після failed: тік знову показує loading, а успіх знімає стан", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValue(new Error("500"));
    const { runtime, timers } = makeRuntime({ seeded: false, pull });
    runtime.start();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      timers[i]!.handler();
      await settle();
    }
    expect(getFirstPullPhase()).toBe("failed");

    pull.mockResolvedValue({ ops: [], next_cursor: null });
    const tick = runtime.pullOnce();
    await settle();
    await tick;
    expect(getFirstPullPhase()).toBe("idle");
  });

  it("сервер притримав рядки (held_back): pull не позначається завершеним (аудит sync #11)", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockResolvedValueOnce({ ops: [], next_cursor: null, held_back: true })
      .mockResolvedValue({ ops: [], next_cursor: null });
    const { runtime, client } = makeRuntime({ seeded: false, pull });
    runtime.start();
    await settle();
    expect(hasCompletedInitialPull("u1")).toBe(false);
    expect(getFirstPullPhase()).toBe("loading");
    // Догін нотаток теж не закритий: притримані рядки можуть бути нотатками.
    const wroteBackfillDone = () =>
      JSON.stringify(client.run.mock.calls).includes("backfill_done:");
    expect(wroteBackfillDone()).toBe(false);

    await runtime.pullOnce();
    expect(hasCompletedInitialPull("u1")).toBe(true);
    expect(getFirstPullPhase()).toBe("idle");
  });

  it("черга записів відкладає bootstrap, але перший pull ще завантажує дані", async () => {
    const phases: string[] = [];
    const pull = vi.fn<ReaderDeps["pull"]>().mockImplementation(async () => {
      phases.push(getFirstPullPhase());
      return { ops: [], next_cursor: null };
    });
    const { runtime, client } = makeRuntime({ seeded: false, pull });
    client.all.mockImplementation(
      async (sql) =>
        (sql.includes("sync_op_outbox") ? [{ one: 1 }] : []) as never[],
    );
    await runtime.pullOnce();
    expect(getFirstPullPhase()).toBe("idle");
    await runtime.pullOnce();
    expect(phases).toEqual(["loading", "idle"]);
    expect(getFirstPullPhase()).toBe("idle");
  });
  it("успішний перший pull лишає фазу idle і не ставить повторів", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockResolvedValue({ ops: [], next_cursor: null });
    const { runtime, timers } = makeRuntime({ seeded: false, pull });
    runtime.start();
    await settle();
    expect(getFirstPullPhase()).toBe("idle");
    expect(timers).toHaveLength(0);
  });

  it("наповнена копія: збій pull не міняє порожній стан і чекає інтервалу", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValue(new Error("500"));
    const { runtime, timers } = makeRuntime({ seeded: true, pull });
    runtime.start();
    await settle();
    expect(getFirstPullPhase()).toBe("idle");
    expect(timers).toHaveLength(0);
  });

  it("503 на першому pull іде в бюджет повторів: failed за 4 запити, а не за 16", async () => {
    const outage = Object.assign(new Error("503"), { status: 503 });
    const pull = vi.fn<ReaderDeps["pull"]>().mockRejectedValue(outage);
    const { runtime, timers } = makeRuntime({ seeded: false, pull });

    runtime.start();
    await settle();
    // Без паузи рейт-ліміту в тіку: один запит, далі повтор першого pull.
    expect(pull).toHaveBeenCalledTimes(1);
    expect(timers.map((t) => t.ms)).toEqual([2_000]);
    for (let i = 0; i < 3; i += 1) {
      timers[i]!.handler();
      await settle();
    }
    expect(getFirstPullPhase()).toBe("failed");
    expect(pull).toHaveBeenCalledTimes(4);
  });

  it("online під час невдалого мережевого запиту повторює його один раз після завершення", async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockResolvedValue({ ops: [], next_cursor: null })
      .mockResolvedValueOnce({ ops: [], next_cursor: null })
      .mockReturnValueOnce(pending);
    const { runtime, eventTarget } = makeRuntime({ seeded: true, pull });
    runtime.start();
    await settle();
    const second = runtime.pullOnce();
    await settle();
    eventTarget.dispatchEvent(new Event("online"));
    eventTarget.dispatchEvent(new Event("online"));
    expect(pull).toHaveBeenCalledTimes(2);
    fail(new TypeError("Failed to fetch"));
    await expect(second).rejects.toThrow("Failed to fetch");
    await settle();
    expect(pull).toHaveBeenCalledTimes(3);
    runtime.stop();
  });
  it.each(["stop", "server", "retry-after"])(
    "не повторює запит після online за умови %s",
    async (reason) => {
      let fail!: (error: Error) => void;
      const pending = new Promise<never>((_, reject) => {
        fail = reject;
      });
      const pull = vi
        .fn<ReaderDeps["pull"]>()
        .mockResolvedValueOnce({ ops: [], next_cursor: null })
        .mockReturnValueOnce(pending);
      const { runtime, eventTarget } = makeRuntime({ seeded: true, pull });
      runtime.start();
      await settle();
      const second = runtime.pullOnce();
      await settle();
      eventTarget.dispatchEvent(new Event("online"));
      if (reason === "stop") runtime.stop();
      fail(
        Object.assign(
          new Error(reason === "server" ? "500" : "Failed to fetch"),
          {
            retryAfterMs: reason === "retry-after" ? 30_000 : undefined,
          },
        ),
      );
      await expect(second).rejects.toThrow();
      await settle();
      expect(pull).toHaveBeenCalledTimes(2);
      runtime.stop();
    },
  );
  it("503 з Retry-After на першому pull: повтор не раніше, ніж просить сервер", async () => {
    const outage = Object.assign(new Error("503"), {
      status: 503,
      retryAfterMs: 30_000,
    });
    const pull = vi.fn<ReaderDeps["pull"]>().mockRejectedValue(outage);
    const { runtime, timers, eventTarget } = makeRuntime({
      seeded: false,
      pull,
    });

    runtime.start();
    await settle();
    expect(pull).toHaveBeenCalledTimes(1);
    eventTarget.dispatchEvent(new Event("online"));
    await settle();
    expect(pull).toHaveBeenCalledTimes(1);
    expect(timers.map((t) => t.ms)).toEqual([30_000]);
  });

  it("stop() знімає запланований повтор і скидає фазу", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValue(new Error("500"));
    const { runtime, timers, clearTimeoutMock } = makeRuntime({
      seeded: false,
      pull,
    });
    runtime.start();
    await settle();
    expect(timers).toHaveLength(1);

    runtime.stop();
    expect(clearTimeoutMock).toHaveBeenCalledWith(1);
    expect(getFirstPullPhase()).toBe("idle");
  });

  it.each(["pull", "snapshot"] as const)(
    "stop() скасовує очікування Retry-After всередині %s",
    async (endpoint) => {
      vi.useFakeTimers();
      const throttled = Object.assign(new Error("rate limited"), {
        status: 429,
        retryAfterMs: 20_000,
      });
      const pull = vi
        .fn<ReaderDeps["pull"]>()
        .mockResolvedValue({ ops: [], next_cursor: null });
      const snapshot = vi
        .fn<NonNullable<ReaderDeps["snapshot"]>>()
        .mockRejectedValueOnce(throttled)
        .mockResolvedValue({ ops: [], as_of_op_id: 10, next_cursor: null });
      if (endpoint === "snapshot") {
        pull.mockRejectedValueOnce(
          new ApiError({
            kind: "http",
            status: 410,
            message: "cursor expired",
            url: "/api/v2/sync/pull",
            body: { code: SYNC_CURSOR_EXPIRED_CODE },
          }),
        );
      } else {
        pull.mockRejectedValueOnce(throttled);
      }
      const { runtime } = makeRuntime({ seeded: true, pull, snapshot });
      runtime.start();
      await vi.advanceTimersByTimeAsync(0);
      const throttledRequest = endpoint === "pull" ? pull : snapshot;
      expect(throttledRequest).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(1);

      runtime.stop();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(throttledRequest).toHaveBeenCalledOnce();
      expect(hasCompletedInitialPull("u1")).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("після stop/start новий pull стартує без очікування старого Retry-After", async () => {
    vi.useFakeTimers();
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValueOnce(
        Object.assign(new Error("rate limited"), {
          status: 429,
          retryAfterMs: 20_000,
        }),
      )
      .mockResolvedValue({ ops: [], next_cursor: null });
    const { runtime } = makeRuntime({ seeded: true, pull });
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(pull).toHaveBeenCalledOnce();

    runtime.stop();
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(hasCompletedInitialPull("u1")).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pull).toHaveBeenCalledTimes(2);
    runtime.stop();
  });

  it("відповідь зупиненого pull не просуває курсор і не змінює стан готовності", async () => {
    type Page = Awaited<ReturnType<ReaderDeps["pull"]>>;
    let respond!: (page: Page) => void;
    const pull = vi.fn<ReaderDeps["pull"]>().mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    const { runtime, client } = makeRuntime({ seeded: true, pull });
    runtime.start();
    await settle();
    expect(pull).toHaveBeenCalledOnce();
    const pending = runtime.pullOnce();
    client.run.mockClear();

    runtime.stop();
    respond({
      ops: [
        {
          id: 9,
          table: "routine_habits",
          op: "insert",
          row: { id: "h1", user_id: "u1", name: "Вода" },
          client_ts: "2026-12-01T10:00:00Z",
          server_ts: "2026-12-01T10:00:00Z",
          origin_device_id: "device-b",
        },
      ],
      next_cursor: null,
    });

    expect(await pending).toMatchObject({ pulled: 0, applied: 0, lastOpId: 0 });
    expect(client.run).not.toHaveBeenCalled();
    expect(hasCompletedInitialPull("u1")).toBe(false);
  });
});
