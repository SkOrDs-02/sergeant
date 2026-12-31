import { afterEach, describe, expect, it, vi } from "vitest";
import { SilpoSyncPoller } from "./syncScheduler.js";

/**
 * Контракт poller-а. Найважливіше — те, заради чого він взагалі існує:
 * без нього чеки підтягуються ЛИШЕ по кнопці, а n8n у проді на паузі
 * (`plataScheduler.ts` фіксує це прямо в коментарі), тож зовнішнього
 * крона, який би смикнув `/api/internal/silpo/sync-all`, немає.
 */

const EMPTY = {
  candidates: 0,
  synced: 0,
  failed: 0,
  receiptsInserted: 0,
  matched: 0,
};

const redis = vi.hoisted(() => vi.fn());
vi.mock("../../lib/redis.js", () => ({ getRedis: redis }));
vi.mock("../../env/env.js", () => ({
  env: {
    SILPO_ENABLED: false,
    REDIS_URL: undefined,
    PUBLIC_API_BASE_URL: "https://api.example.com",
  },
}));
const deps = vi.hoisted(() => ({ syncAll: vi.fn(), ensureClient: vi.fn() }));
vi.mock("./syncAll.js", () => ({ syncAllConnectedUsers: deps.syncAll }));
vi.mock("./oauth.js", () => ({ ensureLiveClientId: deps.ensureClient }));

afterEach(() => {
  redis.mockReset();
  vi.useRealTimers();
});

describe("SilpoSyncPoller", () => {
  it("мовчить, коли інтеграція вимкнена", () => {
    const run = vi.fn();
    const poller = new SilpoSyncPoller({ enabled: false, run });

    poller.start();

    expect(run).not.toHaveBeenCalled();
  });

  it("не бʼє Сільпо одразу на старті процесу", () => {
    vi.useFakeTimers();
    const run = vi.fn().mockResolvedValue(EMPTY);
    const poller = new SilpoSyncPoller({
      enabled: true,
      run,
      startDelayMs: 5 * 60 * 1000,
    });

    poller.start();
    expect(run).not.toHaveBeenCalled();

    // Серія швидких передеплоїв не має перетворюватись на серію прогонів.
    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("передає поріг віку — рестарт не ганяє синк заново", async () => {
    const run = vi.fn().mockResolvedValue(EMPTY);
    const poller = new SilpoSyncPoller({
      enabled: true,
      run,
      startDelayMs: 0,
      minAgeHours: 20,
    });

    poller.start();
    await vi.waitFor(() => expect(run).toHaveBeenCalled());

    expect(run).toHaveBeenCalledWith({ minAgeHours: 20 });
    await poller.stop();
  });

  it("дефолтний поріг — 8 год, тобто ~3 синки на добу, не один", async () => {
    // Пін на константу, а не на «щось передається». Двадцять годин давали
    // один синк на добу, і вечірня покупка в той самий вечір не
    // підхоплювалась ніколи — скарга власника 2026-09-17. Підіймати це
    // число назад = повертати той самий провал, тож нехай тест назве
    // причину замість коміту, який «просто підкрутив константу».
    const run = vi.fn().mockResolvedValue(EMPTY);
    const poller = new SilpoSyncPoller({ enabled: true, run, startDelayMs: 0 });

    poller.start();
    await vi.waitFor(() => expect(run).toHaveBeenCalled());

    expect(run).toHaveBeenCalledWith({ minAgeHours: 8 });
    await poller.stop();
  });

  it("tick не накладається сам на себе", async () => {
    let release: (() => void) | undefined;
    const run = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(EMPTY);
        }),
    );
    const poller = new SilpoSyncPoller({ enabled: true, run, startDelayMs: 0 });

    const first = poller.tick();
    const second = await poller.tick();

    // Другий виклик повертає null, не чекаючи й не запускаючи ще один прогін.
    expect(second).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);

    release?.();
    await first;
  });

  it("падіння прогону не валить процес і не блокує наступний tick", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("upstream down"))
      .mockResolvedValueOnce(EMPTY);
    const poller = new SilpoSyncPoller({ enabled: true, run, startDelayMs: 0 });

    await expect(poller.tick()).resolves.toBeNull();
    await expect(poller.tick()).resolves.toEqual(EMPTY);
  });

  it("щотику перевіряє реєстрацію клієнта, і її збій не скасовує синк", async () => {
    deps.ensureClient.mockRejectedValueOnce(new Error("DCR failed"));
    deps.syncAll.mockResolvedValueOnce(EMPTY);
    const poller = new SilpoSyncPoller({ enabled: true });

    await expect(poller.tick()).resolves.toEqual(EMPTY);

    expect(deps.ensureClient).toHaveBeenCalledWith(
      "https://api.example.com/api/silpo/callback",
    );
  });

  it("stop до першого тика скасовує відкладений старт", async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockResolvedValue(EMPTY);
    const poller = new SilpoSyncPoller({
      enabled: true,
      run,
      startDelayMs: 60_000,
    });

    poller.start();
    await poller.stop();
    vi.advanceTimersByTime(120_000);

    expect(run).not.toHaveBeenCalled();
  });
});

describe("одночасний обхід Сільпо на кількох репліках", () => {
  it("пропускає зайнятий ключ і звільняє лише власний після помилки", async () => {
    const set = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("OK");
    const release = vi.fn().mockResolvedValue(1);
    redis.mockReturnValue({ set, eval: release });
    const run = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    const poller = new SilpoSyncPoller({ enabled: true, run });
    expect(await poller.tick()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(await poller.tick()).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    const [key, owner] = set.mock.calls[1]!;
    expect(set).toHaveBeenLastCalledWith(key, owner, "PX", 3600000, "NX");
    expect(release).toHaveBeenCalledWith(
      expect.stringContaining("ARGV[1]"),
      1,
      key,
      owner,
    );
    expect(owner).not.toBe(set.mock.calls[0]![1]);
  });
  it("не запускає паралельний обхід при збої Redis та зберігає підсумок при помилці звільнення", async () => {
    const set = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce("OK");
    const release = vi.fn().mockRejectedValue(new Error("timeout"));
    redis.mockReturnValue({ set, eval: release });
    const run = vi.fn().mockResolvedValue(EMPTY);
    const poller = new SilpoSyncPoller({ enabled: true, run });
    expect(await poller.tick()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(await poller.tick()).toEqual(EMPTY);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
