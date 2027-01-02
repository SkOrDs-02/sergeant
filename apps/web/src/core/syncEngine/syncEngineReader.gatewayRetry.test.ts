// @vitest-environment jsdom
/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * `SERGEANT-WEB-20`: 502/503/504 під час деплою API повторюється з паузами,
 * що ростуть, і потрапляє в Sentry лише коли всі повтори невдалі.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetInitialPullStateForTests } from "./initialPullState.js";
import {
  createSyncEngineReaderRuntime,
  GATEWAY_RETRY_DELAYS_MS,
} from "./syncEngineReader.js";

type ReaderDeps = Parameters<typeof createSyncEngineReaderRuntime>[0];

const gatewayError = (status: number) =>
  Object.assign(new Error(`status ${status}`), { status });

function makeRuntime(
  resolveUserId: ReaderDeps["resolveUserId"],
  pull: ReaderDeps["pull"] = async () => ({ ops: [], next_cursor: null }),
) {
  const captureException = vi.fn();
  const runtime = createSyncEngineReaderRuntime({
    pull,
    resolveClient: async () => ({
      all: async (_sql: string, params?: readonly unknown[]) =>
        (String(params?.[0] ?? "").startsWith("replica_bootstrap:")
          ? [{ value_int: 2 }]
          : []) as never[],
      run: vi.fn(),
      exec: vi.fn(),
    }),
    resolveUserId,
    originDeviceId: "device-a",
    setInterval: () => "interval",
    clearInterval: vi.fn(),
    eventTarget: new EventTarget(),
    intervalMs: 60_000,
    limit: 100,
    captureException,
  });
  return { runtime, captureException };
}

beforeEach(() => {
  __resetInitialPullStateForTests();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("повтор тіка після 502/503/504", () => {
  it("паузи ростуть і разом перекривають перезапуск API (~45 с)", () => {
    expect(GATEWAY_RETRY_DELAYS_MS).toEqual([2_000, 5_000, 15_000, 30_000]);
  });

  it.each([502, 503, 504])(
    "%i: API піднявся за 20 с, тік доходить, у Sentry порожньо",
    async (status) => {
      const upAt = Date.now() + 20_000;
      const resolveUserId = vi.fn(async () => {
        if (Date.now() < upAt) throw gatewayError(status);
        return "u1";
      });
      const pull = vi.fn(async () => ({ ops: [], next_cursor: null }));
      const { runtime, captureException } = makeRuntime(resolveUserId, pull);

      runtime.start();
      await vi.advanceTimersByTimeAsync(59_000);

      expect(resolveUserId).toHaveBeenCalledTimes(4);
      expect(pull).toHaveBeenCalledTimes(1);
      expect(captureException).not.toHaveBeenCalled();
      runtime.stop();
    },
  );

  it("504 на самому pull повторюється так само", async () => {
    const pull = vi
      .fn<ReaderDeps["pull"]>()
      .mockRejectedValueOnce(gatewayError(504))
      .mockResolvedValue({ ops: [], next_cursor: null });
    const { runtime, captureException } = makeRuntime(async () => "u1", pull);

    runtime.start();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(pull).toHaveBeenCalledTimes(2);
    expect(captureException).not.toHaveBeenCalled();
    runtime.stop();
  });

  it("API лежить довше за всі повтори: рівно одна подія і кінець повторам", async () => {
    const resolveUserId = vi.fn().mockRejectedValue(gatewayError(504));
    const { runtime, captureException } = makeRuntime(resolveUserId);

    runtime.start();
    await vi.advanceTimersByTimeAsync(51_000);
    expect(captureException).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(resolveUserId).toHaveBeenCalledTimes(5);
    expect(captureException).toHaveBeenCalledTimes(1);
    runtime.stop();
  });

  it("зайві тіки під час паузи не витрачають спроби, успіх знімає таймер", async () => {
    const resolveUserId = vi.fn().mockRejectedValue(gatewayError(502));
    const { runtime, captureException } = makeRuntime(resolveUserId);
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);

    for (let i = 0; i < 6; i += 1)
      await expect(runtime.pullOnce()).rejects.toThrow("status 502");
    expect(captureException).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    resolveUserId.mockResolvedValue("u1");
    await runtime.pullOnce();
    expect(vi.getTimerCount()).toBe(0);
    runtime.stop();
  });

  it("500 звітується одразу і без повторів", async () => {
    const resolveUserId = vi.fn().mockRejectedValue(gatewayError(500));
    const { runtime, captureException } = makeRuntime(resolveUserId);
    runtime.start();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(resolveUserId).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledTimes(1);
    runtime.stop();
  });

  it("stop() скасовує повтор", async () => {
    const resolveUserId = vi.fn().mockRejectedValue(gatewayError(504));
    const { runtime } = makeRuntime(resolveUserId);
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    runtime.stop();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(resolveUserId).toHaveBeenCalledTimes(1);
  });
});
