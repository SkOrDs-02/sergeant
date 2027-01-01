/**
 * Tests for the mobile sync v2 writer + reader runtime singletons.
 *
 * Mirrors `apps/web/src/core/syncEngine/singleton.test.ts` so the
 * boot semantics (idempotent boot, error-swallowing, captureException
 * forwarding) stay symmetric with web. Extended with reader-boot tests
 * added in PR-4 (sync-client-wiring mobile parity).
 */
import {
  createSyncEngineWriterRuntime,
  type SyncEngineWriterRuntime,
} from "./syncEngineWriter";
import {
  createSyncEngineReaderRuntime,
  type SyncEngineReaderRuntime,
} from "./syncEngineReader";

import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineWriter,
  getSyncEngineWriter,
  bootSyncEngineReader,
  getSyncEngineReader,
} from "./singleton";

function makeRuntime(): SyncEngineWriterRuntime {
  return {
    start: jest.fn(),
    stop: jest.fn(),
    flushNow: jest.fn(),
    notifyEnqueued: jest.fn(),
    getStatus: jest.fn(),
    recoverAllDeadLetters: jest.fn(),
  } as unknown as SyncEngineWriterRuntime;
}

function makeReaderRuntime(): SyncEngineReaderRuntime {
  return {
    start: jest.fn(),
    stop: jest.fn(),
    pullOnce: jest.fn().mockResolvedValue({
      pulled: 0,
      applied: 0,
      skipped: 0,
      rejected: 0,
      lastOpId: 0,
    }),
  };
}

beforeEach(() => {
  __resetSyncEngineWriterForTests();
});

describe("bootSyncEngineWriter (mobile)", () => {
  it("starts once and returns the same runtime on repeated boot", async () => {
    const runtime = makeRuntime();
    const createRuntime = jest.fn().mockResolvedValue(runtime);

    await expect(bootSyncEngineWriter({ createRuntime })).resolves.toBe(
      runtime,
    );
    await expect(bootSyncEngineWriter({ createRuntime })).resolves.toBe(
      runtime,
    );

    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(getSyncEngineWriter()).toBe(runtime);
  });

  it("does not throw when boot dependencies are unavailable", async () => {
    const captureException = jest.fn();
    const createRuntime = jest.fn().mockRejectedValue(new Error("sqlite down"));

    await expect(
      bootSyncEngineWriter({ createRuntime, captureException }),
    ).resolves.toBeNull();

    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      scope: "sync-v2-writer-boot",
    });
    expect(getSyncEngineWriter()).toBeNull();
  });

  it("clears the failed writer's timer and allows another boot after subscription failure", async () => {
    const error = new Error("NetInfo subscription failed");
    const clearInterval = jest.fn();
    const addEventListener = jest.fn().mockImplementationOnce(() => {
      throw error;
    });
    const captureException = jest.fn();
    const createRuntime = jest.fn(async () =>
      createSyncEngineWriterRuntime({
        pushDeps: {
          drain: jest.fn(),
          push: jest.fn(),
          markSuccess: jest.fn(),
          markRetry: jest.fn(),
          markRejected: jest.fn(),
          planRetry: jest.fn(),
          now: () => new Date(),
        },
        setInterval: () => 17,
        clearInterval,
        eventTarget: { addEventListener, removeEventListener: jest.fn() },
        getStatus: jest.fn(),
        recoverDeadLetter: jest.fn(),
        intervalMs: 30_000,
        limit: 100,
      }),
    );

    await expect(
      bootSyncEngineWriter({ createRuntime, captureException }),
    ).resolves.toBeNull();
    expect(captureException).toHaveBeenCalledWith(error, {
      scope: "sync-v2-writer-boot",
    });
    expect({
      cached: getSyncEngineWriter() !== null,
      cleared: clearInterval.mock.calls,
    }).toEqual({
      cached: false,
      cleared: [[17]],
    });

    const recovered = await bootSyncEngineWriter({ createRuntime });
    expect(recovered).not.toBeNull();
    expect(getSyncEngineWriter()).toBe(recovered);
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(addEventListener).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent boot requests into a single in-flight promise", async () => {
    const runtime = makeRuntime();
    const createRuntime = jest.fn(() => Promise.resolve(runtime));

    const [first, second] = await Promise.all([
      bootSyncEngineWriter({ createRuntime }),
      bootSyncEngineWriter({ createRuntime }),
    ]);

    expect(first).toBe(runtime);
    expect(second).toBe(runtime);
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(runtime.start).toHaveBeenCalledTimes(1);
  });

  it("reports the startup and cleanup errors without caching the failed runtime", async () => {
    const startError = new Error("startup failed");
    const stopError = new Error("cleanup failed");
    const runtime = makeRuntime();
    jest.mocked(runtime.start).mockImplementation(() => {
      throw startError;
    });
    jest.mocked(runtime.stop).mockImplementation(() => {
      throw stopError;
    });
    const captureException = jest.fn();

    await expect(
      bootSyncEngineWriter({
        createRuntime: async () => runtime,
        captureException,
      }),
    ).resolves.toBeNull();

    expect(getSyncEngineWriter()).toBeNull();
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({ errors: [startError, stopError] }),
      { scope: "sync-v2-writer-boot" },
    );
  });

  it("__resetSyncEngineWriterForTests stops the runtime and clears state", async () => {
    const runtime = makeRuntime();
    const createRuntime = jest.fn().mockResolvedValue(runtime);

    await bootSyncEngineWriter({ createRuntime });
    expect(getSyncEngineWriter()).toBe(runtime);

    __resetSyncEngineWriterForTests();
    expect(runtime.stop).toHaveBeenCalledTimes(1);
    expect(getSyncEngineWriter()).toBeNull();
  });
});

describe("bootSyncEngineReader (mobile)", () => {
  beforeEach(() => {
    __resetSyncEngineWriterForTests();
  });

  it("starts once and returns the same runtime on repeated boot", async () => {
    const readerRuntime = makeReaderRuntime();
    const createRuntime = jest.fn().mockResolvedValue(readerRuntime);

    await expect(bootSyncEngineReader({ createRuntime })).resolves.toBe(
      readerRuntime,
    );
    await expect(bootSyncEngineReader({ createRuntime })).resolves.toBe(
      readerRuntime,
    );

    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(readerRuntime.start).toHaveBeenCalledTimes(1);
    expect(getSyncEngineReader()).toBe(readerRuntime);
  });

  it("does not throw when boot dependencies are unavailable", async () => {
    const captureException = jest.fn();
    const createRuntime = jest.fn().mockRejectedValue(new Error("sqlite down"));

    await expect(
      bootSyncEngineReader({ createRuntime, captureException }),
    ).resolves.toBeNull();

    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      scope: "sync-v2-reader-boot",
    });
    expect(getSyncEngineReader()).toBeNull();
  });

  it("clears the failed reader's timer and starts the first pull after subscription succeeds", async () => {
    const error = new Error("AppState subscription failed");
    const clearInterval = jest.fn();
    const addEventListener = jest.fn().mockImplementationOnce(() => {
      throw error;
    });
    const resolveUserId = jest.fn().mockResolvedValue(null);
    const captureException = jest.fn();
    const createRuntime = jest.fn(async () =>
      createSyncEngineReaderRuntime({
        pull: jest.fn(),
        resolveClient: jest.fn(),
        withPullTransaction: jest.fn(),
        resolveUserId,
        originDeviceId: "test-device",
        setInterval: () => 23,
        clearInterval,
        eventTarget: { addEventListener, removeEventListener: jest.fn() },
        intervalMs: 60_000,
        limit: 100,
      }),
    );

    await expect(
      bootSyncEngineReader({ createRuntime, captureException }),
    ).resolves.toBeNull();
    expect(captureException).toHaveBeenCalledWith(error, {
      scope: "sync-v2-reader-boot",
    });
    expect({
      cached: getSyncEngineReader() !== null,
      cleared: clearInterval.mock.calls,
      pullStarted: resolveUserId.mock.calls.length > 0,
    }).toEqual({ cached: false, cleared: [[23]], pullStarted: false });

    const recovered = await bootSyncEngineReader({ createRuntime });
    expect(recovered).not.toBeNull();
    expect(getSyncEngineReader()).toBe(recovered);
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(resolveUserId).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent boot requests into a single in-flight promise", async () => {
    const readerRuntime = makeReaderRuntime();
    const createRuntime = jest.fn(() => Promise.resolve(readerRuntime));

    const [first, second] = await Promise.all([
      bootSyncEngineReader({ createRuntime }),
      bootSyncEngineReader({ createRuntime }),
    ]);

    expect(first).toBe(readerRuntime);
    expect(second).toBe(readerRuntime);
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(readerRuntime.start).toHaveBeenCalledTimes(1);
  });

  it("__resetSyncEngineWriterForTests also stops and clears the reader", async () => {
    const readerRuntime = makeReaderRuntime();
    const createRuntime = jest.fn().mockResolvedValue(readerRuntime);

    await bootSyncEngineReader({ createRuntime });
    expect(getSyncEngineReader()).toBe(readerRuntime);

    __resetSyncEngineWriterForTests();
    expect(readerRuntime.stop).toHaveBeenCalledTimes(1);
    expect(getSyncEngineReader()).toBeNull();
  });
});
