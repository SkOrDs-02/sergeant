// @vitest-environment jsdom
// Status: Active

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { CLIENT_PULL_SUPPORTED_TABLES } from "./applyPullOp";
import { refreshCachesAfterPull } from "./refreshCachesAfterPull";

const { refresh, notify, refreshCompletions } = vi.hoisted(() => {
  const read = () =>
    vi.fn<(client: SqliteMigrationClient, userId: string) => Promise<void>>();
  return {
    refresh: {
      routine: read(),
      finyk: read(),
      fizruk: read(),
      nutrition: read(),
    },
    notify: {
      routine: vi.fn(),
      finyk: vi.fn(),
      fizruk: vi.fn(),
      nutrition: vi.fn(),
    },
    refreshCompletions: read(),
  };
});

vi.mock("../../modules/routine/lib/sqliteReader.js", () => ({
  refreshSqliteCompletions: refreshCompletions,
  refreshSqliteRoutineState: refresh.routine,
}));
vi.mock("../../modules/routine/lib/routineStorage.js", () => ({
  emitRoutineStorage: notify.routine,
}));
vi.mock("../../modules/finyk/lib/sqliteReader.js", () => ({
  refreshFinykSqliteState: refresh.finyk,
}));
vi.mock("../../modules/fizruk/lib/sqliteReader.js", () => ({
  refreshFizrukSqliteState: refresh.fizruk,
}));
vi.mock("../../modules/nutrition/lib/sqliteReader.js", () => ({
  refreshNutritionSqliteState: refresh.nutrition,
}));

const client: SqliteMigrationClient = {
  all: () => [],
  run: vi.fn(),
  exec: vi.fn(),
};
const userId = "qa-cache-refresh";
const domains = ["routine", "finyk", "fizruk", "nutrition"] as const;
const supportedTables = domains.flatMap((domain) =>
  Array.from(CLIENT_PULL_SUPPORTED_TABLES)
    .filter((table) => table.startsWith(`${domain}_`))
    .map((table) => ({ domain, table })),
);

const refreshEvent = "sergeant:sqlite-cache-refresh";
function recordCacheRefresh(event: Event) {
  const module = (event as CustomEvent<{ module: string }>).detail.module;
  if (module === "finyk" || module === "fizruk" || module === "nutrition") {
    notify[module]();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  refreshCompletions.mockResolvedValue(undefined);
  for (const domain of domains) refresh[domain].mockResolvedValue(undefined);
  globalThis.addEventListener(refreshEvent, recordCacheRefresh);
});

afterEach(() => {
  globalThis.removeEventListener(refreshEvent, recordCacheRefresh);
});

describe("refreshCachesAfterPull", () => {
  it.each(supportedTables)(
    "$table оновлює кеш $domain",
    async ({ domain, table }) => {
      await refreshCachesAfterPull(client, userId, new Set([table]));

      expect(refresh[domain]).toHaveBeenCalledExactlyOnceWith(client, userId);
      expect(notify[domain]).toHaveBeenCalledOnce();
      for (const other of domains.filter((value) => value !== domain)) {
        expect(refresh[other]).not.toHaveBeenCalled();
        expect(notify[other]).not.toHaveBeenCalled();
      }
    },
  );

  it("пропускає порожній пакет і таблиці без кешу", async () => {
    await refreshCachesAfterPull(client, userId, new Set());
    await refreshCachesAfterPull(client, userId, new Set(["unknown_table"]));

    for (const domain of domains) {
      expect(refresh[domain]).not.toHaveBeenCalled();
      expect(notify[domain]).not.toHaveBeenCalled();
    }
    expect(refreshCompletions).not.toHaveBeenCalled();
  });

  it("пакет з кількох таблиць оновлює кожен зачеплений кеш один раз і тоді сповіщає UI", async () => {
    await refreshCachesAfterPull(
      client,
      userId,
      new Set([
        "routine_habits",
        "routine_entries",
        "nutrition_recipes",
        "nutrition_prefs",
      ]),
    );

    expect(refreshCompletions).toHaveBeenCalledExactlyOnceWith(client, userId);
    expect(refresh.routine).toHaveBeenCalledExactlyOnceWith(client, userId);
    expect(refreshCompletions).toHaveBeenCalledBefore(refresh.routine);
    expect(refresh.routine).toHaveBeenCalledBefore(notify.routine);
    expect(refresh.nutrition).toHaveBeenCalledExactlyOnceWith(client, userId);
    expect(refresh.nutrition).toHaveBeenCalledBefore(notify.nutrition);
    expect(notify.routine).toHaveBeenCalledOnce();
    expect(notify.nutrition).toHaveBeenCalledOnce();
  });

  it("повертає збій читачеві sync, не розсилаючи сигнал про оновлення невдалого кешу", async () => {
    const failure = new Error("SQLITE_IOERR: cache refresh");
    refreshCompletions.mockRejectedValueOnce(failure);

    await expect(
      refreshCachesAfterPull(client, userId, new Set(["routine_entries"])),
    ).rejects.toBe(failure);
    expect(refresh.routine).not.toHaveBeenCalled();
    expect(notify.routine).not.toHaveBeenCalled();

    await refreshCachesAfterPull(client, userId, new Set(["routine_entries"]));
    expect(refresh.routine).toHaveBeenCalledOnce();
    expect(notify.routine).toHaveBeenCalledOnce();
  });

  it("дочікується повільного кешу Фініка, коли інший модуль уже повернув помилку", async () => {
    const failure = new Error("SQLITE_BUSY: routine cache");
    let completeFinyk = () => {};
    refresh.finyk.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        completeFinyk = resolve;
      }),
    );
    refreshCompletions.mockRejectedValueOnce(failure);

    let settled = false;
    const failedRefresh = refreshCachesAfterPull(
      client,
      userId,
      new Set(["routine_entries", "finyk_manual_expenses"]),
    ).then(
      () => {
        settled = true;
      },
      (error: unknown) => {
        settled = true;
        return error;
      },
    );

    await vi.waitFor(() => {
      expect(refreshCompletions).toHaveBeenCalledOnce();
      expect(refresh.finyk).toHaveBeenCalledOnce();
    });
    const settledWhileFinykWasBusy = settled;
    const notifiedWhileFinykWasBusy = notify.finyk.mock.calls.length;
    completeFinyk();

    await expect(failedRefresh).resolves.toBe(failure);
    expect(settledWhileFinykWasBusy).toBe(false);
    expect(notifiedWhileFinykWasBusy).toBe(0);
    expect(notify.finyk).toHaveBeenCalledOnce();
    expect(notify.routine).not.toHaveBeenCalled();
  });
});
