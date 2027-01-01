/** @status Active */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinykPrefsRebuilder,
  rebuildFinykPrefsAfterQueueEvent,
} from "./finykPrefsRebuild";

const { rebuildView, refreshCaches } = vi.hoisted(() => ({
  rebuildView: vi.fn(),
  refreshCaches: vi.fn(),
}));

vi.mock("./applyPullFinykPrefs.js", () => ({
  rebuildFinykPrefsView: rebuildView,
}));
vi.mock("./refreshCachesAfterPull.js", () => ({
  refreshCachesAfterPull: refreshCaches,
}));

const USER = "finyk-user";
const PREFS = new Set(["finyk_prefs"]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const all = vi
    .fn<
      (
        sql: string,
        params?: readonly unknown[],
      ) => Promise<Record<string, unknown>[]>
    >()
    .mockResolvedValue([{ x: 1 }]);
  const client: SqliteMigrationClient = {
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ) {
      return all(sql, params) as Promise<R[]>;
    },
    exec: vi.fn(),
    run: vi.fn(),
  };
  const readPartitionUserId = vi
    .fn<() => string | null>()
    .mockReturnValue(USER);
  const resolveClient = vi
    .fn<() => Promise<SqliteMigrationClient>>()
    .mockResolvedValue(client);
  const { onTick } = createFinykPrefsRebuilder({
    readPartitionUserId,
    resolveClient,
  });
  return { all, client, onTick, readPartitionUserId, resolveClient };
}

beforeEach(() => {
  rebuildView.mockReset().mockResolvedValue(true);
  refreshCaches.mockReset().mockResolvedValue(undefined);
});

describe("оновлення налаштувань Фініка після тіка синхронізації", () => {
  it("перший тік без партиції не скасовує перевірку після її відкриття", async () => {
    const { client, onTick, readPartitionUserId, resolveClient } = fixture();
    readPartitionUserId.mockReturnValueOnce(null);
    expect(onTick(false)).toBe(false);
    expect(resolveClient).not.toHaveBeenCalled();

    expect(onTick(false)).toBe(false);
    await vi.waitFor(() =>
      expect(refreshCaches).toHaveBeenCalledExactlyOnceWith(
        client,
        USER,
        PREFS,
      ),
    );
    onTick(false);
    expect(resolveClient).toHaveBeenCalledOnce();
  });

  it.each(["client", "outbox", "cache"] as const)(
    "повторює незавершене відновлення після збою %s на наступному чистому тіку",
    async (stage) => {
      const { all, client, onTick, resolveClient } = fixture();
      const error = new Error("Temporary local failure");
      if (stage === "client") resolveClient.mockRejectedValueOnce(error);
      if (stage === "outbox") all.mockRejectedValueOnce(error);
      if (stage === "cache") refreshCaches.mockRejectedValueOnce(error);

      onTick(false);
      await vi.dynamicImportSettled();
      expect(resolveClient).toHaveBeenCalledOnce();
      onTick(false);
      await vi.waitFor(() => {
        expect(refreshCaches).toHaveBeenCalledTimes(stage === "cache" ? 2 : 1);
        expect(refreshCaches).toHaveBeenLastCalledWith(client, USER, PREFS);
      });
      expect(resolveClient).toHaveBeenCalledTimes(2);
    },
  );

  it("не читає чергу попереднього акаунта після зміни партиції під час відкриття БД", async () => {
    const { all, client, onTick, readPartitionUserId, resolveClient } =
      fixture();
    const starting = deferred<SqliteMigrationClient>();
    resolveClient.mockReturnValueOnce(starting.promise);
    onTick(false);
    readPartitionUserId.mockReturnValue("second-user");
    onTick(false);
    starting.resolve(client);

    await vi.waitFor(() =>
      expect(refreshCaches).toHaveBeenCalledExactlyOnceWith(
        client,
        "second-user",
        PREFS,
      ),
    );
    expect(all).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
      "second-user",
    ]);
  });

  it("дає завершитися поточному читанню перед повторним переглядом черги", async () => {
    const { client, onTick, resolveClient } = fixture();
    const refreshing = deferred<void>();
    refreshCaches.mockReturnValueOnce(refreshing.promise);
    onTick(false);
    await vi.waitFor(() => expect(refreshCaches).toHaveBeenCalledOnce());

    expect(onTick(false)).toBe(false);
    expect(onTick(true)).toBe(true);
    expect(onTick(true)).toBe(true);
    expect(resolveClient).toHaveBeenCalledOnce();
    refreshing.resolve();

    await vi.waitFor(() => expect(refreshCaches).toHaveBeenCalledTimes(2));
    expect(refreshCaches).toHaveBeenLastCalledWith(client, USER, PREFS);
    expect(resolveClient).toHaveBeenCalledTimes(2);
  });

  it("відкладає повторну перевірку, якщо акаунт вийшов до її початку", async () => {
    const { client, onTick, readPartitionUserId, resolveClient } = fixture();
    const refreshing = deferred<void>();
    refreshCaches.mockReturnValueOnce(refreshing.promise);
    onTick(false);
    await vi.waitFor(() => expect(refreshCaches).toHaveBeenCalledOnce());

    onTick(true);
    readPartitionUserId.mockReturnValue(null);
    onTick(false);
    refreshing.resolve();
    await vi.dynamicImportSettled();
    expect(resolveClient).toHaveBeenCalledOnce();

    readPartitionUserId.mockReturnValue("next-user");
    onTick(false);
    await vi.waitFor(() =>
      expect(refreshCaches).toHaveBeenLastCalledWith(
        client,
        "next-user",
        PREFS,
      ),
    );
    expect(resolveClient).toHaveBeenCalledTimes(2);
  });

  it("пропускає перебудову, коли в черзі лише pending, та не публікує відсутній знімок", async () => {
    const { all, client } = fixture();
    all.mockResolvedValueOnce([]);
    await rebuildFinykPrefsAfterQueueEvent(client, USER, { onlyIfOdd: true });
    expect(rebuildView).not.toHaveBeenCalled();
    expect(refreshCaches).not.toHaveBeenCalled();

    rebuildView.mockResolvedValueOnce(false);
    await rebuildFinykPrefsAfterQueueEvent(client, USER, { onlyIfOdd: false });
    expect(all).toHaveBeenCalledOnce();
    expect(rebuildView).toHaveBeenCalledExactlyOnceWith(client, USER);
    expect(refreshCaches).not.toHaveBeenCalled();
  });
});
