import { describe, expect, it, vi } from "vitest";
import {
  SqliteWorkerOpenTimeoutError,
  SqliteWorkerStartupError,
} from "./sqliteWorkerClient";
import {
  OPEN_TIMEOUT_RETRY_TIMEOUT_MS,
  OPEN_TIMEOUT_RETRY_PAUSE_MS,
  openWithRetry,
  type WorkerOpenAttemptOptions,
} from "./workerOpenRetry";

function hooks() {
  return {
    isLockContention: () => false,
    onRetry: vi.fn(),
    onGiveUp: vi.fn(),
    sleep: vi.fn(async (_ms: number) => {}),
  };
}

describe("openWithRetry", () => {
  it("перша спроба висне, друга відкриває OPFS - фолбеку немає", async () => {
    const h = hooks();
    const seen: WorkerOpenAttemptOptions[] = [];
    const result = await openWithRetry(async (opts) => {
      seen.push(opts);
      if (seen.length === 1) throw new SqliteWorkerOpenTimeoutError();
      return { vfs: "opfs-sahpool" as const };
    }, h);

    expect(result).toEqual({ vfs: "opfs-sahpool" });
    expect(seen).toEqual([
      {},
      { openTimeoutMs: OPEN_TIMEOUT_RETRY_TIMEOUT_MS },
    ]);
    expect(h.onGiveUp).not.toHaveBeenCalled();
    expect(h.onRetry).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout" }),
    );
  });

  it("другий таймаут поспіль - фолбек, третьої спроби немає", async () => {
    const h = hooks();
    const attempt = vi.fn(async () => {
      throw new SqliteWorkerOpenTimeoutError();
    });
    expect(await openWithRetry(attempt, h)).toBeNull();
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(h.onGiveUp).toHaveBeenCalledTimes(1);
  });

  it("після тимчасового збою запуску відкриває новий воркер", async () => {
    const h = hooks();
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new SqliteWorkerStartupError("worker error"))
      .mockResolvedValueOnce("opfs");
    await expect(openWithRetry(attempt, h)).resolves.toBe("opfs");
    expect(attempt).toHaveBeenNthCalledWith(2, {
      openTimeoutMs: OPEN_TIMEOUT_RETRY_TIMEOUT_MS,
    });
    expect(h.onRetry).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "startup" }),
    );
    expect(h.onGiveUp).not.toHaveBeenCalled();
  });

  it("за замовчуванням дає першому воркеру час завершитись", async () => {
    vi.useFakeTimers();
    try {
      const { onRetry, onGiveUp, isLockContention } = hooks();
      const attempt = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new SqliteWorkerStartupError("worker error"))
        .mockResolvedValueOnce("opfs");
      const opening = openWithRetry(attempt, {
        onRetry,
        onGiveUp,
        isLockContention,
      });
      await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_RETRY_PAUSE_MS - 1);
      expect(attempt).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(opening).resolves.toBe("opfs");
      expect(attempt).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("таймаут після збою запуску використав той самий бюджет повтору", async () => {
    const h = hooks();
    const attempt = vi
      .fn<() => Promise<never>>()
      .mockRejectedValueOnce(new SqliteWorkerStartupError("worker error"))
      .mockRejectedValueOnce(new SqliteWorkerOpenTimeoutError());
    await expect(openWithRetry(attempt, h)).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(h.onGiveUp).toHaveBeenCalledTimes(1);
  });

  it("не-таймаут (немає OPFS) - одразу фолбек без повтору", async () => {
    const h = hooks();
    const attempt = vi.fn(async () => {
      throw new Error("Missing required OPFS APIs");
    });
    expect(await openWithRetry(attempt, h)).toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(h.onGiveUp).toHaveBeenCalledTimes(1);
  });

  it("передає необгорнуту причину фолбеку без повторної спроби", async () => {
    const h = hooks();
    const reason = { name: "SqliteWorkerStartupError" };
    const attempt = vi.fn<() => Promise<never>>().mockRejectedValue(reason);
    await expect(openWithRetry(attempt, h)).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(h.onRetry).not.toHaveBeenCalled();
    expect(h.onGiveUp).toHaveBeenCalledWith(reason);
  });

  it("конкуренція за пул повторюється не більше чотирьох разів", async () => {
    const h = { ...hooks(), isLockContention: () => true };
    const attempt = vi.fn(async () => {
      throw new Error("busy");
    });
    expect(await openWithRetry(attempt, h)).toBeNull();
    expect(attempt).toHaveBeenCalledTimes(5);
    expect(h.sleep.mock.calls.map(([ms]) => ms)).toEqual([
      150, 400, 1000, 2000,
    ]);
  });
});
