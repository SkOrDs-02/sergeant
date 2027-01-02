// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openSqliteInWorker,
  openSqliteMemoryInWorker,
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
  onerror: ((event: { message: string }) => void) | null;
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

  it("міграція у сумісному воркері потребує одного повідомлення", async () => {
    installWorker((request) => {
      const reply = happyResponder()(request);
      return reply?.ok && reply.kind === "open"
        ? { ...reply, result: { ...reply.result, migrate: true } }
        : reply;
    });
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    await conn.migrateAtomically?.("check", "body", "insert", "001");
    expect(live?.seen.map((r) => r.kind)).toEqual(["open", "migrate"]);
    expect(live?.seen[1]).toMatchObject({
      checkSql: "check",
      sql: "body",
      insertSql: "insert",
      name: "001",
    });
  });

  it("воркер без позначки batch: пакет іде стейтментами по одному", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    expect(conn.migrateAtomically).toBeUndefined();
    expect(conn.supportsBatch).toBe(false);

    await conn.batch([
      { sql: "INSERT INTO t VALUES (?)", bind: [1] },
      { sql: "INSERT INTO t VALUES (?)", bind: [2] },
    ]);

    expect(live?.seen.map((r) => r.kind)).toEqual(["open", "run", "run"]);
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
    expect(String(await inFlight)).toContain("worker crashed");
  });

  it("кидає там, де Worker недоступний узагалі", async () => {
    await expect(openSqliteInWorker("db", OPEN_OPTS)).rejects.toThrow(
      /Worker is unavailable/,
    );
  });

  it("закриття гасить воркер", async () => {
    installWorker(happyResponder());

    const conn = await openSqliteInWorker("db", OPEN_OPTS);
    await conn.close();

    expect(live?.terminate).toHaveBeenCalled();
  });
});

/**
 * Прод 2026-12-29 (iPhone, вхід через Google): сторінка входу лежала в
 * back/forward cache і тримала OPFS-пул, тож нова йшла в памʼять.
 */
describe("сторінка йде в back/forward cache", () => {
  const transition = (type: "pagehide" | "pageshow", persisted: boolean) => {
    const event = new Event(type);
    Object.defineProperty(event, "persisted", { value: persisted });
    window.dispatchEvent(event);
  };
  const settled = async (promise: Promise<unknown>): Promise<boolean> => {
    let done = false;
    promise.then(
      () => (done = true),
      () => (done = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    return done;
  };

  // Повернення на сторінку знімає стан «у кеші» для наступного тесту.
  afterEach(() => transition("pageshow", true));

  it("одразу вбиває воркер, що тримає пул, і не відхиляє його виклики", async () => {
    installWorker((request) =>
      request.kind === "run" ? null : happyResponder()(request),
    );
    const conn = await openSqliteInWorker("sergeant-anon.db", OPEN_OPTS);
    const inFlight = conn.run("INSERT", []);

    transition("pagehide", true);

    expect(live?.terminate).toHaveBeenCalledTimes(1);
    expect(await settled(inFlight)).toBe(false);
    expect(await settled(conn.run("INSERT", []))).toBe(false);
  });

  it("вбиває і воркер, який ще відкриває базу", async () => {
    installWorker(() => null);
    const opening = openSqliteInWorker("sergeant-anon.db", OPEN_OPTS);

    transition("pagehide", true);

    expect(live?.terminate).toHaveBeenCalledTimes(1);
    expect(await settled(opening)).toBe(false);
  });

  it("не забирає пул назад, поки сторінка в кеші", async () => {
    installWorker(happyResponder());
    transition("pagehide", true);

    const opening = openSqliteInWorker("sergeant-anon.db", OPEN_OPTS);

    expect(live).toBeNull();
    expect(await settled(opening)).toBe(false);
  });

  it("не чіпає базу на звичайному закритті сторінки", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteInWorker("sergeant-anon.db", OPEN_OPTS);

    transition("pagehide", false);

    expect(live?.terminate).not.toHaveBeenCalled();
    await expect(conn.exec("SELECT 1")).resolves.toBeUndefined();
    await conn.close();
  });

  it("не чіпає базу в памʼяті: пул вона не тримає, а дані загинули б", async () => {
    installWorker(happyResponder());
    const conn = await openSqliteMemoryInWorker();

    transition("pagehide", true);

    expect(live?.terminate).not.toHaveBeenCalled();
    await expect(conn.exec("SELECT 1")).resolves.toBeUndefined();
    await conn.close();
  });
});
