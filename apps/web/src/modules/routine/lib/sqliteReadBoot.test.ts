import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSqliteDbMock,
  migrateMock,
  refreshCompletionsMock,
  refreshStateMock,
  recordReadFallbackMock,
  warnMock,
  debugMock,
  activeUserIdMock,
} = vi.hoisted(() => ({
  getSqliteDbMock: vi.fn(),
  activeUserIdMock: vi.fn((): string | null => "u1"),
  migrateMock: vi.fn(),
  refreshCompletionsMock: vi.fn(),
  refreshStateMock: vi.fn(),
  recordReadFallbackMock: vi.fn(),
  warnMock: vi.fn(),
  debugMock: vi.fn(),
}));

vi.mock("@shared/lib", () => ({
  logger: { warn: warnMock, debug: debugMock },
}));
vi.mock("../../../core/observability/dualWriteTelemetry.js", () => ({
  recordReadFallback: recordReadFallbackMock,
}));
vi.mock("../../../core/db/sqlite.js", () => ({
  getSqliteDb: getSqliteDbMock,
  readActiveSqliteUserId: activeUserIdMock,
}));
vi.mock("./clientMigrate.js", () => ({ migrateRoutine: migrateMock }));
vi.mock("./sqliteReader.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sqliteReader.js")>()),
  refreshSqliteCompletions: refreshCompletionsMock,
  refreshSqliteRoutineState: refreshStateMock,
  holdRoutineColdPatchAfterBootFailure: () => false,
}));

import {
  __resetRoutineReadBootStateForTests,
  isRoutineReadBootExhausted,
} from "./readBootState";
import {
  ROUTINE_BOOT_RETRY_DELAYS_MS,
  __resetSqliteReadBootForTests,
  bootSqliteReadPath,
  prepareRoutineReadPathForUser,
} from "./sqliteReadBoot";

describe("bootSqliteReadPath", () => {
  afterEach(() => {
    vi.useRealTimers();
    __resetSqliteReadBootForTests();
    __resetRoutineReadBootStateForTests();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    __resetSqliteReadBootForTests();
    const client = { id: "client" };
    getSqliteDbMock.mockResolvedValue({ migrationClient: () => client });
    migrateMock.mockResolvedValue(undefined);
    refreshCompletionsMock.mockResolvedValue(undefined);
    refreshStateMock.mockResolvedValue(undefined);
  });

  it("skips when userId is null", async () => {
    expect(await bootSqliteReadPath(null)).toBe(false);
    expect(getSqliteDbMock).not.toHaveBeenCalled();
  });

  it("boots the read path and warms both caches", async () => {
    expect(await bootSqliteReadPath("u1")).toBe(true);
    expect(migrateMock).toHaveBeenCalled();
    expect(refreshCompletionsMock).toHaveBeenCalledWith({ id: "client" }, "u1");
    expect(refreshStateMock).toHaveBeenCalledWith({ id: "client" }, "u1");
  });

  it("is idempotent — a second call no-ops", async () => {
    await bootSqliteReadPath("u1");
    getSqliteDbMock.mockClear();
    expect(await bootSqliteReadPath("u1")).toBe(false);
    expect(getSqliteDbMock).not.toHaveBeenCalled();
  });

  it("відкриття бази гостя після зміни акаунта не блокує новий бут", async () => {
    let release!: (handle: { migrationClient: () => { id: string } }) => void;
    const opening = new Promise<{ migrationClient: () => { id: string } }>(
      (resolve) => {
        release = resolve;
      },
    );
    prepareRoutineReadPathForUser("local-anon");
    getSqliteDbMock.mockImplementationOnce(() => opening);
    const guest = bootSqliteReadPath("local-anon");
    prepareRoutineReadPathForUser("u1");
    release({ migrationClient: () => ({ id: "guest-client" }) });

    expect(await guest).toBe(false);
    expect(refreshCompletionsMock).not.toHaveBeenCalled();
    expect(refreshStateMock).not.toHaveBeenCalled();
    expect(await bootSqliteReadPath("u1")).toBe(true);
    expect(refreshStateMock).toHaveBeenCalledWith({ id: "client" }, "u1");
  });

  it("falls back and records telemetry when boot throws", async () => {
    getSqliteDbMock.mockRejectedValue(new Error("no-wasm"));
    expect(await bootSqliteReadPath("u1")).toBe(false);
    expect(warnMock).toHaveBeenCalled();
    expect(recordReadFallbackMock).toHaveBeenCalledWith(
      "routine",
      "boot-failed: no-wasm",
    );
  });

  it("повторює читання диска після транзієнтного збою буту (N2)", async () => {
    vi.useFakeTimers();
    getSqliteDbMock.mockRejectedValueOnce(new Error("transient"));
    expect(await bootSqliteReadPath("u1")).toBe(false);
    expect(refreshStateMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(ROUTINE_BOOT_RETRY_DELAYS_MS[0] ?? 0);
    expect(refreshStateMock).toHaveBeenCalledWith({ id: "client" }, "u1");
    expect(recordReadFallbackMock).toHaveBeenCalledWith(
      "routine",
      "boot-recovered-on-retry",
    );
    // Після успіху нових спроб немає.
    getSqliteDbMock.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getSqliteDbMock).not.toHaveBeenCalled();
  });

  it("скасовує повтори, якщо між збоєм і повтором змінився користувач", async () => {
    vi.useFakeTimers();
    // Гість: активна партиція SQLite анонімна (null).
    activeUserIdMock.mockReturnValue(null);
    getSqliteDbMock.mockRejectedValueOnce(new Error("transient"));
    expect(await bootSqliteReadPath("local-anon")).toBe(false);
    // Гість увійшов в акаунт без reload: партиція вже чужа для цього повтору.
    activeUserIdMock.mockReturnValue("u2");
    getSqliteDbMock.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getSqliteDbMock).not.toHaveBeenCalled();
    expect(refreshStateMock).not.toHaveBeenCalled();
    expect(recordReadFallbackMock).toHaveBeenCalledWith(
      "routine",
      "boot-retry-cancelled-user-changed",
    );
    activeUserIdMock.mockReturnValue("u1");
  });

  it("повтори обмежені: після вичерпання лишається патч у журналі", async () => {
    vi.useFakeTimers();
    getSqliteDbMock.mockRejectedValue(new Error("down"));
    await bootSqliteReadPath("u1");
    expect(isRoutineReadBootExhausted()).toBe(false); // ще пробуємо
    await vi.advanceTimersByTimeAsync(120_000);
    expect(isRoutineReadBootExhausted()).toBe(true); // читання не вдалося
    // 1 спроба буту + по одній на кожну затримку.
    expect(getSqliteDbMock).toHaveBeenCalledTimes(
      1 + ROUTINE_BOOT_RETRY_DELAYS_MS.length,
    );
    expect(recordReadFallbackMock).toHaveBeenCalledWith(
      "routine",
      "boot-retries-exhausted",
    );
  });
});
