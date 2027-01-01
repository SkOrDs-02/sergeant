/**
 * Mobile tests for the sync v2 reader runtime.
 *
 * Mirrors `apps/web/src/core/syncEngine/syncEngineReader.test.ts` adapted for
 * the Jest runtime: `jest.mock()` replaces `vi.mock()`, `jest.fn()` replaces
 * `vi.fn()`, and imports omit the `.js` extensions that the web Vitest suite
 * needs.
 */

// Prefixed with `mock` so Jest's hoisting transform allows the reference
// inside the jest.mock() factory.
const mockApplyPullOp = jest.fn().mockResolvedValue("applied" as const);

jest.mock("./applyPullOp", () => ({
  applyPullOp: (...args: unknown[]) => mockApplyPullOp(...args),
}));

jest.mock("./refreshCachesAfterPull", () => ({
  refreshCachesAfterPull: jest.fn().mockResolvedValue(undefined),
}));

import type { SyncV2PullOp } from "@sergeant/api-client";

import {
  createSyncEngineReaderRuntime as createRuntime,
  type SyncEngineReaderDeps,
} from "./syncEngineReader";
import { refreshCachesAfterPull } from "./refreshCachesAfterPull";

function createSyncEngineReaderRuntime(
  deps: Omit<SyncEngineReaderDeps, "withPullTransaction">,
) {
  return createRuntime({
    ...deps,
    withPullTransaction: async (apply) => apply(await deps.resolveClient()),
  });
}

describe("createSyncEngineReaderRuntime (mobile)", () => {
  beforeEach(() => {
    mockApplyPullOp.mockClear();
    mockApplyPullOp.mockResolvedValue("applied" as const);
    jest.mocked(refreshCachesAfterPull).mockClear();
  });

  it("pulls pages, applies ops, and advances the cursor", async () => {
    const pull = jest.fn().mockResolvedValue({
      ops: [
        {
          id: 5,
          table: "routine_entries",
          op: "insert",
          row: { id: "h1", user_id: "u1", name: "Run" },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:01.000Z",
          origin_device_id: "device-b",
        },
      ],
      next_cursor: null,
    });

    const runCalls: unknown[][] = [];
    const client = {
      all: jest.fn((sql: string) => {
        if (sql.includes("sync_op_cursor")) return [];
        return [];
      }),
      run: jest.fn((_sql: string, params?: readonly unknown[]) => {
        runCalls.push([...(params ?? [])]);
      }),
      exec: jest.fn(),
    };

    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () => client,
      resolveUserId: async () => "u1",
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    const result = await runtime.pullOnce();
    expect(result.pulled).toBe(1);
    expect(result.applied).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.rejected).toBe(0);
    expect(mockApplyPullOp).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledWith(0, {
      limit: 100,
      originDeviceId: "device-a",
    });
  });

  it("returns zero counts when userId is not resolved", async () => {
    const pull = jest.fn();
    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () =>
        ({ all: jest.fn(() => []), run: jest.fn(), exec: jest.fn() }) as never,
      resolveUserId: async () => null,
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    const result = await runtime.pullOnce();
    expect(result.pulled).toBe(0);
    expect(result.applied).toBe(0);
    expect(pull).not.toHaveBeenCalled();
  });

  it("coalesces concurrent pullOnce calls into a single in-flight promise", async () => {
    const pull = jest.fn().mockResolvedValue({ ops: [], next_cursor: null });
    const client = {
      all: jest.fn(() => []),
      run: jest.fn(),
      exec: jest.fn(),
    };

    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () => client,
      resolveUserId: async () => "u1",
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    const [r1, r2] = await Promise.all([
      runtime.pullOnce(),
      runtime.pullOnce(),
    ]);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(r1).toBe(r2);
  });

  it.each([123, null])(
    "повторює pull при поверненні на передній план і знімає підписку (таймер %s)",
    async (handle) => {
      const pull = jest.fn().mockResolvedValue({ ops: [], next_cursor: null });
      const addEventListener = jest.fn<void, [string, () => void]>();
      const removeEventListener = jest.fn();
      const setInterval = jest.fn(() => handle);
      const clearInterval = jest.fn();

      const runtime = createSyncEngineReaderRuntime({
        pull,
        resolveClient: async () =>
          ({
            all: jest.fn(() => []),
            run: jest.fn(),
            exec: jest.fn(),
          }) as never,
        resolveUserId: async () => "u1",
        originDeviceId: "device-a",
        setInterval,
        clearInterval,
        eventTarget: { addEventListener, removeEventListener },
        intervalMs: 60_000,
        limit: 100,
      });

      runtime.stop();
      expect(removeEventListener).not.toHaveBeenCalled();
      runtime.start();
      expect(addEventListener).toHaveBeenCalledWith(
        "visibilitychange",
        expect.any(Function),
      );
      expect(setInterval).toHaveBeenCalledTimes(1);
      await runtime.pullOnce();
      const foreground = addEventListener.mock.calls[0]?.[1];
      if (!foreground) throw new Error("expected the foreground listener");
      foreground();
      await runtime.pullOnce();
      expect(pull).toHaveBeenCalledTimes(2);

      runtime.stop();
      expect(removeEventListener).toHaveBeenCalledWith(
        "visibilitychange",
        expect.any(Function),
      );
      expect(clearInterval.mock.calls).toEqual(
        handle === null ? [] : [[handle]],
      );
    },
  );

  it("start is idempotent — registers listener only once", () => {
    const addEventListener = jest.fn();
    const runtime = createSyncEngineReaderRuntime({
      pull: jest.fn().mockResolvedValue({ ops: [], next_cursor: null }),
      resolveClient: async () =>
        ({ all: jest.fn(() => []), run: jest.fn(), exec: jest.fn() }) as never,
      resolveUserId: async () => null,
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener,
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    runtime.start();
    runtime.start();
    expect(addEventListener).toHaveBeenCalledTimes(1);
  });

  it("paginates through multiple pages until next_cursor is null", async () => {
    const pull = jest
      .fn()
      .mockResolvedValueOnce({
        ops: [
          {
            id: 1,
            table: "routine_entries",
            op: "insert",
            row: { id: "e1", user_id: "u1" },
            client_ts: "2026-07-10T08:00:00.000Z",
            server_ts: "2026-07-10T08:00:00.000Z",
            origin_device_id: "device-b",
          },
        ],
        next_cursor: 1,
      })
      .mockResolvedValueOnce({
        ops: [
          {
            id: 2,
            table: "routine_entries",
            op: "insert",
            row: { id: "e2", user_id: "u1" },
            client_ts: "2026-07-10T09:00:00.000Z",
            server_ts: "2026-07-10T09:00:00.000Z",
            origin_device_id: "device-b",
          },
        ],
        next_cursor: null,
      });

    const client = {
      all: jest.fn(() => []),
      run: jest.fn(),
      exec: jest.fn(),
    };

    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () => client,
      resolveUserId: async () => "u1",
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    const result = await runtime.pullOnce();
    expect(pull).toHaveBeenCalledTimes(2);
    expect(result.pulled).toBe(2);
    expect(result.applied).toBe(2);
  });

  it.each(["pull", "refresh"])(
    "повторює оновлення кешу потрібного акаунта після збою %s",
    async (failure) => {
      const error = new Error("temporary failure");
      const refresh = jest.mocked(refreshCachesAfterPull);
      const pull = jest.fn().mockResolvedValueOnce({
        ops: [
          {
            id: 4,
            table: "routine_entries",
            op: "insert",
            row: { id: "e1", user_id: "u1" },
            client_ts: "2026-07-10T08:00:00.000Z",
            server_ts: "2026-07-10T08:00:01.000Z",
            origin_device_id: "device-b",
          },
        ],
        next_cursor: failure === "pull" ? 4 : null,
      });
      if (failure === "pull") pull.mockRejectedValueOnce(error);
      else refresh.mockRejectedValueOnce(error);
      pull.mockResolvedValue({ ops: [], next_cursor: null });

      let userId = "u1";
      const cursors = new Map<unknown, number>();
      const client = {
        all: jest.fn((_sql: string, params?: readonly unknown[]) => {
          const cursor = cursors.get(params?.[0]);
          return (cursor === undefined ? [] : [{ value_int: cursor }]) as never;
        }),
        run: jest.fn((_sql: string, params: readonly unknown[]) => {
          const [key, cursor] = params;
          if (typeof cursor === "number") cursors.set(key, cursor);
        }),
        exec: jest.fn(),
      };
      const runtime = createSyncEngineReaderRuntime({
        pull,
        resolveClient: async () => client,
        resolveUserId: async () => userId,
        originDeviceId: "device-a",
        setInterval: jest.fn(),
        clearInterval: jest.fn(),
        eventTarget: {
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        },
        intervalMs: 60_000,
        limit: 100,
      });

      await expect(runtime.pullOnce()).rejects.toBe(error);
      expect(mockApplyPullOp).toHaveBeenCalledTimes(1);
      expect(client.run).toHaveBeenCalledTimes(1);
      refresh.mockClear();

      userId = "u2";
      await runtime.pullOnce();
      expect(refresh).not.toHaveBeenCalled();

      userId = "u1";
      expect(await runtime.pullOnce()).toMatchObject({
        applied: 0,
        lastOpId: 4,
      });
      expect(refresh).toHaveBeenCalledWith(
        client,
        "u1",
        new Set(["routine_entries"]),
      );
      await runtime.pullOnce();
      expect(refresh).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["enabled", "missing", "throws"])(
    "обробляє пропущену й відхилену операції при спостереженні %s",
    async (reporting) => {
      const op: SyncV2PullOp = {
        id: 8,
        table: "routine_entries",
        op: "insert",
        row: { id: "entry", user_id: "u1", note: "private payload" },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:01.000Z",
        origin_device_id: "device-b",
      };
      mockApplyPullOp
        .mockResolvedValueOnce("skipped")
        .mockResolvedValueOnce("rejected");
      const captureException = jest.fn(() => {
        if (reporting === "throws") throw new Error("reporter unavailable");
      });
      const client = {
        all: jest.fn(() => []),
        run: jest.fn(),
        exec: jest.fn(),
      };
      const runtime = createSyncEngineReaderRuntime({
        pull: async () => ({ ops: [op, { ...op, id: 9 }], next_cursor: null }),
        resolveClient: async () => client,
        resolveUserId: async () => "u1",
        originDeviceId: "device-a",
        setInterval: jest.fn(),
        clearInterval: jest.fn(),
        eventTarget: {
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        },
        ...(reporting === "missing" ? {} : { captureException }),
        intervalMs: 60_000,
        limit: 100,
      });

      expect(await runtime.pullOnce()).toEqual({
        pulled: 2,
        applied: 0,
        skipped: 1,
        rejected: 1,
        lastOpId: 9,
      });
      expect(client.run).toHaveBeenCalledTimes(1);
      expect(refreshCachesAfterPull).not.toHaveBeenCalled();
      if (reporting === "missing") {
        expect(captureException).not.toHaveBeenCalled();
      } else {
        expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
          scope: "sync-v2-pull-apply",
          tags: {
            area: "sync",
            sync_direction: "pull",
            sync_table: "routine_entries",
            sync_op: "insert",
          },
          opId: 9,
        });
      }
    },
  );

  it("reports scheduled pull failure and rejects a manual pull waiting on it", async () => {
    const pull = jest.fn().mockRejectedValue(new Error("network error"));
    const captureException = jest.fn();

    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () =>
        ({ all: jest.fn(() => []), run: jest.fn(), exec: jest.fn() }) as never,
      resolveUserId: async () => "u1",
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
      captureException,
    });

    runtime.start();
    await expect(runtime.pullOnce()).rejects.toThrow("network error");
    runtime.stop();
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      scope: "sync-v2-pull-tick",
    });
  });
});
