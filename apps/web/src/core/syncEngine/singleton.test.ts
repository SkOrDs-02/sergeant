import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncEngineWriterRuntime } from "./syncEngineWriter";

// `singleton.ts` статично імпортує `authClient`, який на module-load створює
// Better Auth клієнт і читає `window.location` — у node-environment тестів
// `window` відсутній. Тести інжектять власний `createRuntime`, тож реальний
// authClient тут не потрібен.
vi.mock("../auth/authClient", () => ({
  getSession: vi.fn(async () => ({ data: null, error: null })),
}));

// Власність локальної бази - зовнішній стан для цього модуля: у node-env
// `navigator.locks` немає, тож без мока кожна вкладка вважалась би лідером
// і гілку послідовника ніхто б не перевірив.
const ownership = vi.hoisted(() => ({
  value: "leader" as "leader" | "follower",
  yielding: false,
  listeners: new Set<() => void>(),
}));
vi.mock("../db/dbOwnership", () => ({
  claimDbOwnership: () =>
    Promise.resolve(ownership.yielding ? "follower" : ownership.value),
  readDbOwnership: () => ownership.value,
  subscribeDbOwnership: (fn: () => void) => {
    ownership.listeners.add(fn);
    return () => ownership.listeners.delete(fn);
  },
}));

function becomeFollower(): void {
  ownership.value = "follower";
  for (const fn of [...ownership.listeners]) fn();
}

const handoffPhases = [
  { phase: "закриття SQLite ще триває", closed: false },
  { phase: "базу вже передано", closed: true },
];

import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineReader,
  bootSyncEngineWriter,
  getSyncEngineReader,
  getSyncEngineWriter,
  pauseSyncEngineReader,
} from "./singleton";
import { notifyOutboxEnqueued } from "./outboxNudge";

function makeRuntime(): SyncEngineWriterRuntime {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    flushNow: vi.fn(),
    notifyEnqueued: vi.fn(),
    getStatus: vi.fn(),
    recoverAllDeadLetters: vi.fn(),
  } as unknown as SyncEngineWriterRuntime;
}

beforeEach(() => {
  __resetSyncEngineWriterForTests();
  ownership.value = "leader";
  ownership.yielding = false;
  ownership.listeners.clear();
});

describe("bootSyncEngineWriter", () => {
  // `FULL-20261125-DATA-3`: рядок, що ліг у чергу до реєстрації нуджа
  // (реплей журналу після перезавантаження), чекав першого тіку ~30 с.
  it("після старту штовхає чергу, якщо в ній уже є рядки", async () => {
    vi.useFakeTimers();
    try {
      const created = makeRuntime();
      vi.mocked(created.getStatus)
        .mockResolvedValueOnce({ pending: 0 } as never)
        .mockResolvedValueOnce({ pending: 2 } as never);
      await bootSyncEngineWriter({ createRuntime: async () => created });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(created.notifyEnqueued).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3_500);
      expect(created.notifyEnqueued).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("порожня черга на старті нічого не штовхає", async () => {
    vi.useFakeTimers();
    try {
      const created = makeRuntime();
      vi.mocked(created.getStatus).mockResolvedValue({ pending: 0 } as never);
      await bootSyncEngineWriter({ createRuntime: async () => created });
      await vi.advanceTimersByTimeAsync(6_000);
      expect(created.getStatus).toHaveBeenCalledTimes(2);
      expect(created.notifyEnqueued).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts once and returns the same runtime on repeated boot", async () => {
    const runtime = makeRuntime();
    const createRuntime = vi.fn().mockResolvedValue(runtime);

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

  it("зупиняє частково запущений writer і реєструє обробник черги після успішної спроби", async () => {
    const startupError = new Error("online listener unavailable");
    const failed = makeRuntime();
    vi.mocked(failed.start).mockImplementationOnce(() => {
      throw startupError;
    });
    const recovered = makeRuntime();
    const createRuntime = vi
      .fn()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(recovered);
    const captureException = vi.fn();

    await expect(
      bootSyncEngineWriter({ createRuntime, captureException }),
    ).resolves.toBeNull();
    expect(getSyncEngineWriter()).toBeNull();
    expect(failed.stop).toHaveBeenCalledOnce();
    expect(captureException).toHaveBeenCalledWith(startupError, {
      scope: "sync-v2-writer-boot",
    });
    expect(ownership.listeners.size).toBe(0);
    notifyOutboxEnqueued();
    expect(failed.notifyEnqueued).not.toHaveBeenCalled();

    await expect(bootSyncEngineWriter({ createRuntime })).resolves.toBe(
      recovered,
    );
    notifyOutboxEnqueued();
    expect(recovered.notifyEnqueued).toHaveBeenCalledOnce();
    expect(ownership.listeners.size).toBe(1);
  });

  it("shares one in-flight boot across concurrent callers", async () => {
    const runtime = makeRuntime();
    let resolveCreate: (r: SyncEngineWriterRuntime) => void = () => {};
    const createRuntime = vi.fn(
      () =>
        new Promise<SyncEngineWriterRuntime>((res) => {
          resolveCreate = res;
        }),
    );

    const p1 = bootSyncEngineWriter({ createRuntime });
    const p2 = bootSyncEngineWriter({ createRuntime });
    // Фабрика тепер викликається ПІСЛЯ того, як розвʼязалось лідерство, тож
    // розвʼязувати її проміс одразу немає чого - його ще не створили.
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalled());
    resolveCreate(runtime);
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe(runtime);
    expect(r2).toBe(runtime);
    expect(createRuntime).toHaveBeenCalledTimes(1);
  });

  // Прод 2026-09-22 (SERGEANT-WEB-1A): вкладка-послідовник тягнула операції
  // в памʼятєву базу й відхиляла їх усі - 12 подій за 4 секунди.
  it("не піднімає рантайм у вкладці-послідовнику", async () => {
    ownership.value = "follower";
    const createRuntime = vi.fn().mockResolvedValue(makeRuntime());

    await expect(bootSyncEngineWriter({ createRuntime })).resolves.toBeNull();

    expect(createRuntime).not.toHaveBeenCalled();
    expect(getSyncEngineWriter()).toBeNull();
  });

  it("зупиняє рантайм, коли базу забрала інша вкладка", async () => {
    const runtime = makeRuntime();
    const createRuntime = vi.fn().mockResolvedValue(runtime);
    await bootSyncEngineWriter({ createRuntime });
    expect(runtime.start).toHaveBeenCalledTimes(1);

    becomeFollower();

    expect(runtime.stop).toHaveBeenCalledTimes(1);
    expect(getSyncEngineWriter()).toBeNull();
  });

  it.each(handoffPhases)(
    "не запускає writer, якщо $phase",
    async ({ closed }) => {
      const writer = makeRuntime();
      const createRuntime = vi.fn(async () => {
        ownership.yielding = true;
        if (closed) becomeFollower();
        return writer;
      });

      await expect(bootSyncEngineWriter({ createRuntime })).resolves.toBeNull();
      expect(createRuntime).toHaveBeenCalledOnce();
      expect(writer.start).not.toHaveBeenCalled();
      expect(getSyncEngineWriter()).toBeNull();
      expect(ownership.listeners.size).toBe(0);
    },
  );

  // Догін курсора робить саме reader: 51 запит /api/v2/sync/pull за 80 с із
  // вкладки-послідовника, заміряно на планшеті 2026-09-23.
  it("не піднімає reader у вкладці-послідовнику", async () => {
    ownership.value = "follower";
    const createRuntime = vi
      .fn()
      .mockResolvedValue({ start: vi.fn(), stop: vi.fn(), pullOnce: vi.fn() });

    await expect(bootSyncEngineReader({ createRuntime })).resolves.toBeNull();

    expect(createRuntime).not.toHaveBeenCalled();
    expect(getSyncEngineReader()).toBeNull();
  });

  it("зупиняє reader, коли базу забрала інша вкладка", async () => {
    const reader = { start: vi.fn(), stop: vi.fn(), pullOnce: vi.fn() };
    await bootSyncEngineReader({
      createRuntime: vi.fn().mockResolvedValue(reader),
    });
    expect(reader.start).toHaveBeenCalledTimes(1);

    becomeFollower();

    expect(reader.stop).toHaveBeenCalledTimes(1);
    expect(getSyncEngineReader()).toBeNull();
  });

  it("повторно запускає reader під час паузи та не підміняє її звільнення запізнілим результатом", async () => {
    const resume = await pauseSyncEngineReader();
    const releasedFailedReader = vi.fn();
    const releasedActiveReader = vi.fn();
    let resolveFailedPause!: (release: () => void) => void;
    const delayedPause = new Promise<() => void>((resolve) => {
      resolveFailedPause = resolve;
    });
    const startupError = new Error("visibility listener unavailable");
    const failed = {
      start: vi.fn(() => {
        throw startupError;
      }),
      stop: vi.fn(),
      pullOnce: vi.fn(),
      pause: vi.fn(() => delayedPause),
    };
    const active = {
      start: vi.fn(),
      stop: vi.fn(),
      pullOnce: vi.fn(),
      pause: vi.fn().mockResolvedValue(releasedActiveReader),
    };
    const createRuntime = vi
      .fn()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(active);
    const captureException = vi.fn();
    try {
      await expect(
        bootSyncEngineReader({ createRuntime, captureException }),
      ).resolves.toBeNull();
      expect(getSyncEngineReader()).toBeNull();
      expect(failed.stop).toHaveBeenCalledOnce();
      expect(captureException).toHaveBeenCalledWith(startupError, {
        scope: "sync-v2-reader-boot",
      });

      await expect(bootSyncEngineReader({ createRuntime })).resolves.toBe(
        active,
      );
      expect(active.pause).toHaveBeenCalledOnce();
      resolveFailedPause(releasedFailedReader);
      await delayedPause;
      expect(releasedFailedReader).toHaveBeenCalledOnce();
      expect(releasedActiveReader).not.toHaveBeenCalled();
    } finally {
      resume();
    }
    expect(releasedActiveReader).toHaveBeenCalledOnce();
  });

  it.each(handoffPhases)(
    "не запускає reader, якщо $phase",
    async ({ closed }) => {
      const reader = {
        start: vi.fn(),
        stop: vi.fn(),
        pullOnce: vi.fn(),
        pause: vi.fn(),
      };
      const createRuntime = vi.fn(async () => {
        ownership.yielding = true;
        if (closed) becomeFollower();
        return reader;
      });

      await expect(bootSyncEngineReader({ createRuntime })).resolves.toBeNull();
      expect(createRuntime).toHaveBeenCalledOnce();
      expect(reader.start).not.toHaveBeenCalled();
      expect(getSyncEngineReader()).toBeNull();
      expect(ownership.listeners.size).toBe(0);
    },
  );

  it("does not throw when boot dependencies are unavailable", async () => {
    const captureException = vi.fn();
    const createRuntime = vi.fn().mockRejectedValue(new Error("sqlite down"));

    await expect(
      bootSyncEngineWriter({ createRuntime, captureException }),
    ).resolves.toBeNull();

    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      scope: "sync-v2-writer-boot",
    });
    expect(getSyncEngineWriter()).toBeNull();
  });
});
