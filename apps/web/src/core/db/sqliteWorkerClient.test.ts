// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openSqliteInWorker,
  openSqliteMemoryInWorker,
  SqliteWorkerStartupError,
  SqliteWorkerError,
} from "./sqliteWorkerClient";
import type {
  SqliteWorkerRequest,
  SqliteWorkerResponse,
} from "./sqliteProtocol";

/**
 * Протокол воркера бази — стадія 1 спеки `sqlite-opfs-worker.md`.
 *
 * Тести стежать за одним інваріантом: жоден виклик не лишається без
 * відповіді. База в іншому потоці має рівно три способи підвести — не
 * піднятись, зависнути на відкритті й померти посеред роботи — і кожен із
 * них тут окремим випадком.
 */

const OPEN_OPTS = {
  directory: "/sergeant/sqlite",
  initialCapacity: 24,
  minFreeSlots: 8,
} as const;

type Responder = (request: SqliteWorkerRequest) => SqliteWorkerResponse | null;

interface FakeWorker {
  onmessage: ((event: { data: SqliteWorkerResponse }) => void) | null;
  onerror:
    ((event: { message: string; preventDefault?: () => void }) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage: (data: SqliteWorkerRequest) => void;
  terminate: () => void;
  readonly seen: SqliteWorkerRequest[];
}

let live: FakeWorker | null = null;

function installWorker(respond: Responder): void {
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: function FakeWorkerCtor(this: unknown, url: URL) {
      expect(url.searchParams.get("opfs-disable")).toBe("1");
      const seen: SqliteWorkerRequest[] = [];
      const worker: FakeWorker = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        seen,
        postMessage: (data) => {
          seen.push(data);
          const reply = respond(data);
          if (reply) queueMicrotask(() => worker.onmessage?.({ data: reply }));
        },
        terminate: vi.fn(),
      };
      live = worker;
      return worker;
    },
  });
}

/** Відповідає на все успішно; `all` віддає заздалегідь підготовані рядки. */
function happyResponder(rows: unknown[] = []): Responder {
  return (request) => {
    switch (request.kind) {
      case "open":
        return {
          id: request.id,
          ok: true,
          kind: "open",
          result: {
            dbName: request.dbName,
            grewBy: 4,
            diagnostics: { capacity: 24, fileCount: 3 },
            imported: false,
          },
        };
      case "openMemory":
        return {
          id: request.id,
          ok: true,
          kind: "open",
          result: {
            dbName: ":memory:",
            grewBy: 0,
            diagnostics: null,
            imported: false,
          },
        };
      case "all":
        return { id: request.id, ok: true, kind: "all", rows };
      case "diagnostics":
        return {
          id: request.id,
          ok: true,
          kind: "diagnostics",
          result: { capacity: 24, fileCount: 3 },
        };
      case "prune":
        return {
          id: request.id,
          ok: true,
          kind: "prune",
          result: { removed: [], kept: [] },
        };
      default:
        return { id: request.id, ok: true, kind: request.kind };
    }
  };
}

afterEach(() => {
  vi.useRealTimers();
  live = null;
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: undefined,
  });
});

describe("openSqliteInWorker", () => {
  it("відкриває базу і доносить, на скільки виріс пул", async () => {
    installWorker(happyResponder());

    const conn = await openSqliteInWorker("sergeant-anon.db", OPEN_OPTS);

    expect(conn.dbName).toBe("sergeant-anon.db");
    expect(conn.grewBy).toBe(4);
    expect(live?.seen[0]).toMatchObject({
      kind: "open",
      dbName: "sergeant-anon.db",
      initialCapacity: 24,
      minFreeSlots: 8,
    });
  });

  it("доносить знімок kvvfs до воркера як є, без SQLite на цьому боці", async () => {
    installWorker(happyResponder());
    const snapshot = { size: 4096, journal: null, pages: ["abc"] };

    await openSqliteInWorker("sergeant-anon.db", {
      ...OPEN_OPTS,
      importKvvfs: snapshot,
    });

    expect(live?.seen[0]).toMatchObject({
      kind: "open",
      importKvvfs: snapshot,
    });
  });

  it("не шле порожнього поля знімка, коли переливати нічого", async () => {
    installWorker(happyResponder());

    await openSqliteInWorker("sergeant-anon.db", {
      ...OPEN_OPTS,
      importKvvfs: null,
    });

    expect(live?.seen[0]).not.toHaveProperty("importKvvfs");
  });

  it("памʼятева база теж живе у воркері (PR-T1)", async () => {
    installWorker(happyResponder([[1]]));

    const conn = await openSqliteMemoryInWorker();

    expect(conn.dbName).toBe(":memory:");
    expect(live?.seen[0]).toEqual({ id: 1, kind: "openMemory" });
    await expect(conn.all("SELECT 1", [], "array")).resolves.toEqual([[1]]);
  });

  it("кожен виклик отримує СВОЮ відповідь, навіть коли вони перемішані", async () => {
    // Відповіді навмисно у зворотному порядку: кореляція йде по id, а не
    // по черзі надходження — інакше два паралельні запити обмінялися б
    // результатами, і це був би найтихіший клас багів, який тут можливий.
    const queued: SqliteWorkerResponse[] = [];
    installWorker((request) => {
      if (request.kind === "open") return happyResponder()(request);
      if (request.kind === "all") {
        queued.push({
          id: request.id,
          ok: true,
          kind: "all",
          rows: [[request.sql]],
        });
        if (queued.length === 2) {
          for (const reply of queued.reverse()) {
            queueMicrotask(() => live?.onmessage?.({ data: reply }));
          }
        }
        return null;
      }
      return happyResponder()(request);
    });

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const [first, second] = await Promise.all([
      conn.all("SELECT 1", [], "array"),
      conn.all("SELECT 2", [], "array"),
    ]);

    expect(first).toEqual([["SELECT 1"]]);
    expect(second).toEqual([["SELECT 2"]]);
  });

  it("перетворює помилку воркера на SqliteWorkerError із кодом", async () => {
    installWorker((request) =>
      request.kind === "open"
        ? happyResponder()(request)
        : {
            id: request.id,
            ok: false,
            error: {
              name: "SQLite3Error",
              message: "SQLITE_IOERR: disk I/O error",
              resultCode: 10,
            },
          },
    );

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const failure = await conn
      .run("INSERT INTO t VALUES (1)", [])
      .catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(SqliteWorkerError);
    // Саме `resultCode` розводить переповнене сховище (10) і переповнений
    // пул (14). Загубити його — повернутись до здогадів.
    expect((failure as SqliteWorkerError).resultCode).toBe(10);
  });

  it("воркер без позначки batch: пакет іде стейтментами по одному", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    expect(conn.supportsBatch).toBe(false);

    await conn.batch([
      { sql: "INSERT INTO t VALUES (?)", bind: [1] },
      { sql: "INSERT INTO t VALUES (?)", bind: [2] },
    ]);

    expect(live?.seen.map((r) => r.kind)).toEqual(["open", "run", "run"]);
  });

  it("воркер з підтримкою batch отримує весь пакет одним повідомленням", async () => {
    const reply = happyResponder();
    installWorker((request) => {
      const response = reply(request);
      return response?.ok && response.kind === "open"
        ? { ...response, result: { ...response.result, batch: true } }
        : response;
    });
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const statements = [
      { sql: "INSERT INTO t VALUES (?)", bind: [1] },
      { sql: "INSERT INTO t VALUES (?)", bind: [2] },
    ];

    await conn.batch(statements);

    expect(live?.seen.map((request) => request.kind)).toEqual([
      "open",
      "batch",
    ]);
    expect(live?.seen.at(-1)).toMatchObject({ kind: "batch", statements });
  });

  it("«невідомий kind» на batch: виклик не висить, запис іде покроково, batch вимкнено", async () => {
    installWorker((request) => {
      if (request.kind === "batch") {
        return {
          id: request.id,
          ok: false,
          error: {
            name: "SqliteWorkerUnknownKind",
            message: 'sqlite-worker: unknown kind "batch"',
            resultCode: null,
          },
        };
      }
      const reply = happyResponder()(request);
      return reply?.ok && reply.kind === "open"
        ? { ...reply, result: { ...reply.result, batch: true } }
        : reply;
    });
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    expect(conn.supportsBatch).toBe(true);

    const statements = [{ sql: "INSERT INTO t VALUES (?)", bind: [1] }];
    await conn.batch(statements);
    expect(conn.supportsBatch).toBe(false);
    await conn.batch(statements);

    expect(live?.seen.map((r) => r.kind)).toEqual([
      "open",
      "batch",
      "run",
      "run",
    ]);
  });

  it("інша помилка batch не ховається за покроковим шляхом", async () => {
    installWorker((request) => {
      if (request.kind === "batch") {
        return {
          id: request.id,
          ok: false,
          error: {
            name: "SQLite3Error",
            message: "SQLITE_FULL",
            resultCode: 13,
          },
        };
      }
      const reply = happyResponder()(request);
      return reply?.ok && reply.kind === "open"
        ? { ...reply, result: { ...reply.result, batch: true } }
        : reply;
    });
    const conn = await openSqliteInWorker("db", OPEN_OPTS);

    await expect(
      conn.batch([{ sql: "INSERT INTO t VALUES (1)", bind: [] }]),
    ).rejects.toBeInstanceOf(SqliteWorkerError);
    expect(conn.supportsBatch).toBe(true);
    expect(live?.seen.map((r) => r.kind)).toEqual(["open", "batch"]);
  });

  it("не мовчить, коли відкриття зависло", async () => {
    vi.useFakeTimers();
    installWorker(() => null);

    const pending = openSqliteInWorker("db", OPEN_OPTS).catch(
      (err: unknown) => err,
    );
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await pending).toBeInstanceOf(Error);
    expect(live?.terminate).toHaveBeenCalled();
  });

  it("позначає порожню помилку запуску для повтору і завершує воркер", async () => {
    installWorker(() => null);
    const open = openSqliteInWorker("db", OPEN_OPTS);
    const preventDefault = vi.fn();
    live?.onerror?.({ message: "", preventDefault });

    await expect(open).rejects.toBeInstanceOf(SqliteWorkerStartupError);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(live?.terminate).toHaveBeenCalledOnce();
  });

  it("відкриває резервну базу новим воркером після тимчасового збою запуску", async () => {
    installWorker(() => null);
    const open = openSqliteMemoryInWorker();
    const opened = expect(open).resolves.toMatchObject({ dbName: ":memory:" });
    const failed = live;
    const preventDefault = vi.fn();
    failed?.onerror?.({ message: "", preventDefault });
    installWorker(happyResponder());

    await opened;
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(failed?.terminate).toHaveBeenCalledOnce();
    expect(live).not.toBe(failed);
    expect(live?.seen.map((r) => r.kind)).toEqual(["openMemory"]);
    await (await open).close();
  });

  it("відхиляє відкриття резервної бази після другого збою запуску", async () => {
    const attempts: FakeWorker[] = [];
    installWorker(() => {
      if (!live) throw new Error("Воркер не створено");
      const worker = live;
      attempts.push(worker);
      queueMicrotask(() => worker.onerror?.(new ErrorEvent("error")));
      return null;
    });

    await expect(openSqliteMemoryInWorker()).rejects.toBeInstanceOf(
      SqliteWorkerStartupError,
    );
    expect(attempts).toHaveLength(2);
    for (const worker of attempts)
      expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it.each([
    ["UnknownError", "The operation failed for an unknown transient reason"],
    ["SecurityError", "Storage access denied"],
  ])(
    "зберігає причину відмови файлового сховища %s (%s)",
    async (name, message) => {
      installWorker((request) => ({
        id: request.id,
        ok: false,
        error: { name, message, resultCode: null },
      }));
      await expect(openSqliteInWorker("db", OPEN_OPTS)).rejects.toMatchObject({
        name,
        message,
      });
      expect(live?.terminate).toHaveBeenCalledOnce();
    },
  );

  it("відхиляє незавершені виклики, коли воркер помер", async () => {
    installWorker((request) =>
      request.kind === "open" ? happyResponder()(request) : null,
    );

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const inFlight = conn
      .all("SELECT 1", [], "array")
      .catch((err: unknown) => err);
    live?.onerror?.({ message: "worker crashed" });

    // Без цього виклик висів би вічно, а застосунок виглядав би просто
    // задумливим — найгірший спосіб відмовити.
    expect(await inFlight).toBeInstanceOf(Error);
    expect(await inFlight).not.toBeInstanceOf(SqliteWorkerStartupError);
    expect(String(await inFlight)).toContain("worker crashed");
    expect(live?.terminate).toHaveBeenCalledOnce();
  });

  it("звільняє воркер, якщо відповідь не вдалося десеріалізувати", async () => {
    installWorker((request) =>
      request.kind === "open" ? happyResponder()(request) : null,
    );

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const pending = conn.exec("SELECT 1");
    const rejected = expect(pending).rejects.toThrow(
      "sqlite-worker: message could not be deserialized",
    );
    live?.onmessageerror?.();
    await rejected;

    await expect(conn.exec("SELECT 2")).rejects.toThrow(
      "sqlite-worker: message could not be deserialized",
    );
    await conn.close();
    expect(live?.seen.map((request) => request.kind)).toEqual(["open", "exec"]);
    expect(live?.terminate).toHaveBeenCalledOnce();
  });

  it("кидає там, де Worker недоступний узагалі", async () => {
    await expect(openSqliteInWorker("db", OPEN_OPTS)).rejects.toThrow(
      /Worker is unavailable/,
    );
  });

  it("повертає заповненість пулу і доносить до воркера правила прибирання", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteInWorker("db", OPEN_OPTS);

    await expect(conn.diagnostics()).resolves.toEqual({
      capacity: 24,
      fileCount: 3,
    });
    await expect(conn.prune(["db"], ["orphan.db"], false)).resolves.toEqual({
      removed: [],
      kept: [],
    });
    expect(live?.seen.at(-1)).toMatchObject({
      kind: "prune",
      keep: ["db"],
      force: ["orphan.db"],
      sweep: false,
    });
  });

  it("збій діагностики залишає зʼєднання придатним до запитів", async () => {
    const reply = happyResponder([[1]]);
    installWorker((request) =>
      request.kind === "diagnostics"
        ? {
            id: request.id,
            ok: false,
            error: {
              name: "SQLite3Error",
              message: "Diagnostics unavailable",
              resultCode: null,
            },
          }
        : reply(request),
    );
    const conn = await openSqliteInWorker("db", OPEN_OPTS);

    await expect(conn.diagnostics()).resolves.toBeNull();
    await expect(conn.all("SELECT 1", [], "array")).resolves.toEqual([[1]]);
    expect(live?.terminate).not.toHaveBeenCalled();
  });

  it("звільняє воркер після wipe і повторно не закриває його", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteInWorker("db", OPEN_OPTS);

    await conn.wipe();
    await conn.close();

    expect(live?.seen.map((request) => request.kind)).toEqual(["open", "wipe"]);
    expect(live?.terminate).toHaveBeenCalledOnce();
  });

  it("закриття гасить воркер", async () => {
    installWorker(happyResponder());

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    await conn.close();

    expect(live?.terminate).toHaveBeenCalled();
  });

  it("завершує воркер, який не відповів на close", async () => {
    vi.useFakeTimers();
    const reply = happyResponder();
    installWorker((request) =>
      request.kind === "close" ? null : reply(request),
    );
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const finished = vi.fn();
    const closing = conn.close().catch(finished);

    await vi.advanceTimersByTimeAsync(30_000);

    expect(finished).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "sqlite-worker: close timed out",
      }),
    );
    expect(live?.terminate).toHaveBeenCalledOnce();
    await closing;
    await expect(conn.exec("SELECT 1")).rejects.toThrow("connection closed");
  });

  it("завершує воркер, який не відповів на wipe", async () => {
    vi.useFakeTimers();
    const reply = happyResponder();
    installWorker((request) =>
      request.kind === "wipe" ? null : reply(request),
    );
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const failed = vi.fn();
    const wiping = conn.wipe().catch(failed);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(failed).not.toHaveBeenCalled();
    expect(live?.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "sqlite-worker: wipe timed out",
      }),
    );
    expect(live?.terminate).toHaveBeenCalledOnce();
    await wiping;
    await conn.close();
    expect(live?.seen.map(({ kind }) => kind)).toEqual(["open", "wipe"]);
  });

  it("прибирає запит із черги після синхронної відмови postMessage", async () => {
    const failure = new DOMException(
      "Cannot clone a function",
      "DataCloneError",
    );
    const reply = happyResponder();
    installWorker((request) => {
      if (request.kind === "run") throw failure;
      return reply(request);
    });
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const deletePending = vi.spyOn(Map.prototype, "delete");
    try {
      const write = conn.run("INSERT INTO t VALUES (?)", [() => {}]);
      const id = live?.seen.at(-1)?.id;
      expect(id).toBeDefined();
      await expect(write).rejects.toBe(failure);
      expect(deletePending).toHaveBeenCalledWith(id);
      await expect(conn.exec("SELECT 1")).resolves.toBeUndefined();
      expect(live?.terminate).not.toHaveBeenCalled();
    } finally {
      deletePending.mockRestore();
    }
  });

  it("ігнорує спізнілу відповідь на вже завершений запит", async () => {
    const reply = happyResponder();
    installWorker((request) =>
      request.kind === "all" ? null : reply(request),
    );
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    const firstRequest = live?.seen[0];
    if (!firstRequest) throw new Error("Missing SQLite open request");
    const opened = reply(firstRequest);
    if (!opened) throw new Error("Missing SQLite open response");

    const finished = vi.fn();
    const query = conn.all("SELECT 1", [], "array").then(finished);
    const current = live?.seen.at(-1);
    if (!current) throw new Error("Missing SQLite query request");
    live?.onmessage?.({ data: opened });
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();

    live?.onmessage?.({
      data: { id: current.id, kind: "all", ok: true, rows: [[1]] },
    });
    await query;
    expect(finished).toHaveBeenCalledExactlyOnceWith([[1]]);
  });

  it.each([
    openSqliteMemoryInWorker,
    () => openSqliteInWorker("db", OPEN_OPTS),
  ])(
    "відхиляє підтвердження чужої операції під час відкриття (%#)",
    async (open) => {
      installWorker(({ id }) => ({ id, ok: true, kind: "run" }));

      await expect(open()).rejects.toThrow("expected open reply, received run");
      expect(live?.terminate).toHaveBeenCalledOnce();
    },
  );

  it("відхиляє відповідь іншого типу замість вигадувати порожній результат", async () => {
    const reply = happyResponder();
    installWorker((request) =>
      request.kind === "open"
        ? reply(request)
        : { id: request.id, ok: true, kind: "run" },
    );
    const conn = await openSqliteInWorker("db", OPEN_OPTS);

    await expect(conn.all("SELECT 1", [], "array")).rejects.toThrow(
      "expected all reply, received run",
    );
    await expect(conn.prune([], [], false)).rejects.toThrow(
      "expected prune reply, received run",
    );
    await expect(conn.diagnostics()).resolves.toBeNull();
  });
});
