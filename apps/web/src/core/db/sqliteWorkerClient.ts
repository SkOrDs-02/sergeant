/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * Клієнт бази, що живе у воркері — стадія 1 спеки
 * [`sqlite-opfs-worker.md`](../../../../../docs/work/specs/sqlite-opfs-worker.md).
 *
 * Обов'язок один: перетворити повідомлення на проміси і НІКОЛИ не лишити
 * виклик без відповіді. Три способи, якими база в іншому потоці може
 * підвести, і всі три закриті тут:
 *
 * 1. Воркер не піднявся взагалі (CSP, старий рушій) — `openSqliteInWorker`
 *    кидає, і `sqlite.ts` спокійно йде на свій наявний фолбек.
 * 2. Відкриття зависло — таймаут. Ініціалізація WASM на телефоні повільна,
 *    тож поріг щедрий, але скінченний.
 * 3. Воркер помер посеред роботи — усі незавершені виклики відхиляються
 *    разом, а не висять вічно. Це найпідліший випадок: без цього застосунок
 *    виглядав би просто «задумливим».
 *
 * AI-DANGER: SQL-запити не мають таймауту. Таймаут завершальних команд
 * обмежує очікування під час виходу або передачі доступу до бази.
 * Транзакція на 1356 рядків — легітимно довга, і відхилити її по таймеру
 * означало б порвати запис посередині. Межу тут ставить смерть воркера, а
 * не годинник.
 */
import workerUrl from "./sqliteWorker?worker&url";
import {
  OPEN_TIMEOUT_RETRY_PAUSE_MS,
  OPEN_TIMEOUT_RETRY_TIMEOUT_MS,
} from "./workerOpenRetry";
import type {
  KvvfsSnapshot,
  SqliteWorkerBind,
  SqliteWorkerCall,
  SqliteWorkerDiagnostics,
  SqliteWorkerPruneResult,
  SqliteWorkerRequest,
  SqliteWorkerResponse,
  SqliteWorkerRowMode,
  SqliteWorkerStatement,
  SqliteWorkerUnknownKindName,
} from "./sqliteProtocol";

/** Скільки чекаємо на `open`: ініціалізація WASM + підняття пулу. */
const OPEN_TIMEOUT_MS = 30_000;
const TEARDOWN_TIMEOUT_MS = 30_000;

/**
 * Відкриття не вклалось у таймаут. Окремий клас, щоб `sqlite.ts` міг
 * відрізнити «воркер мовчить» (варто одна повторна спроба з новим
 * воркером) від чесної відмови середовища (ретрай безглуздий).
 */
export class SqliteWorkerOpenTimeoutError extends Error {
  constructor() {
    super("sqlite-worker: timed out");
    this.name = "SqliteWorkerOpenTimeoutError"; // зіставляється за name у workerOpenRetry.ts
  }
}

/** A transient worker startup failure before the first open reply. */
export class SqliteWorkerStartupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SqliteWorkerStartupError";
  }
}

export interface SqliteWorkerConnection {
  readonly dbName: string;
  /** Скільки слотів пул доростив на відкритті. */
  readonly grewBy: number;
  /** Чи справді відбувся імпорт старої бази (стадія 2). */
  readonly imported: boolean;
  exec(sql: string): Promise<void>;
  run(sql: string, bind: SqliteWorkerBind): Promise<void>;
  /**
   * Чи воркер уміє `batch` (поле `batch` у відповіді на відкриття). Стає
   * `false` до кінця життя зʼєднання, якщо воркер відповів «невідомий kind».
   */
  readonly supportsBatch?: boolean;
  /**
   * Пакет записів однією транзакцією у воркері (див. `sqliteProtocol.ts`).
   * Воркер без `batch` отримує ті самі стейтменти по одному `run`, тобто
   * без атомарності, але й без втрати запису.
   */
  batch(statements: readonly SqliteWorkerStatement[]): Promise<void>;
  all(
    sql: string,
    bind: SqliteWorkerBind,
    rowMode: SqliteWorkerRowMode,
  ): Promise<unknown[]>;
  diagnostics(): Promise<SqliteWorkerDiagnostics | null>;
  close(): Promise<void>;
  wipe(): Promise<void>;
  /** priv-05: прибрати осиротілі файли баз цього пулу (див. воркер). */
  prune(
    keep: readonly string[],
    force: readonly string[],
    sweep: boolean,
  ): Promise<SqliteWorkerPruneResult>;
}

export interface SqliteWorkerOpenOptions {
  readonly directory: string;
  readonly initialCapacity: number;
  readonly minFreeSlots: number;
  /**
   * Знімок старого kvvfs-сховища для перелиття (стадія 2), або `null`.
   * Байти бази з нього збирає вже воркер — див. `kvvfsConvert.ts`.
   */
  readonly importKvvfs?: KvvfsSnapshot | null;
  /** Перевизначає {@link OPEN_TIMEOUT_MS}; для повторної спроби після таймауту. */
  readonly openTimeoutMs?: number;
}

/**
 * Помилка, що прийшла з воркера, з відновленим `resultCode`.
 *
 * Код тут не декорація: `SQLITE_IOERR` (10) і `SQLITE_CANTOPEN` (14) — це
 * дві РІЗНІ причини (переповнене сховище проти переповненого пулу), і саме
 * за цією цифрою їх розвели під час розбору 2026-09-14.
 */
export class SqliteWorkerError extends Error {
  readonly resultCode: number | null;
  constructor(name: string, message: string, resultCode: number | null) {
    super(message);
    this.name = name;
    this.resultCode = resultCode;
  }
}

type Pending = {
  resolve: (response: SqliteWorkerResponse) => void;
  reject: (err: unknown) => void;
};

type SuccessfulReply = Extract<SqliteWorkerResponse, { ok: true }>;
type RequestKind = SqliteWorkerCall["kind"];
type ReplyFor<K extends RequestKind> = SuccessfulReply & {
  readonly kind: K extends "openMemory" ? "open" : K;
};

function spawnWorker(): Worker {
  if (typeof Worker === "undefined") {
    throw new Error("sqlite-worker: Worker is unavailable");
  }
  // Skip only the optional async OPFS proxy (4 s timeout per worker in WebKit).
  // sqliteWorkerHandler installs the independent SAH pool explicitly.
  const url = new URL(workerUrl, window.location.href);
  url.searchParams.set("opfs-disable", "1");
  return new Worker(url, {
    type: "module",
  });
}

/**
 * Піднімає воркер і відкриває в ньому базу на OPFS-SAH пулі.
 *
 * Кидає, якщо щось пішло не так — успіх тут означає робочу базу, а не
 * «воркер начебто стартував». Рішення про фолбек ухвалює виклик у
 * `sqlite.ts`, бо лише там відомо, куди падати.
 */
export function openSqliteInWorker(
  dbName: string,
  options: SqliteWorkerOpenOptions,
): Promise<SqliteWorkerConnection> {
  const importKvvfs = options.importKvvfs ?? undefined;
  return connect(
    dbName,
    {
      kind: "open",
      dbName,
      directory: options.directory,
      initialCapacity: options.initialCapacity,
      minFreeSlots: options.minFreeSlots,
      ...(importKvvfs ? { importKvvfs } : {}),
    },
    options.openTimeoutMs ?? OPEN_TIMEOUT_MS,
  );
}

/**
 * Піднімає воркер із базою `:memory:` — без жодного сховища.
 *
 * AI-CONTEXT: до 2026-11-18 така база відкривалась на головному потоці
 * власною копією sqlite-wasm. Від PR-T1 (рішення власника Б) копії там
 * немає, тож і памʼятева база живе у воркері: пристрій без OPFS у воркері
 * і друга вкладка (пул тримає перша) отримують ту саму SQL-поверхню, що й
 * основний шлях. Кидає, якщо воркер не піднявся взагалі.
 */
export async function openSqliteMemoryInWorker(): Promise<SqliteWorkerConnection> {
  try {
    return await connect(":memory:", { kind: "openMemory" }, OPEN_TIMEOUT_MS);
  } catch (err) {
    if (!(err instanceof SqliteWorkerStartupError)) throw err;
    // Дати завершеному воркеру звільнити ресурси, перш ніж створити новий.
    await new Promise<void>((resolve) =>
      setTimeout(resolve, OPEN_TIMEOUT_RETRY_PAUSE_MS),
    );
    return connect(
      ":memory:",
      { kind: "openMemory" },
      OPEN_TIMEOUT_RETRY_TIMEOUT_MS,
    );
  }
}

async function connect(
  dbName: string,
  openRequest: Extract<SqliteWorkerCall, { kind: "open" | "openMemory" }>,
  openTimeoutMs: number,
): Promise<SqliteWorkerConnection> {
  const worker = spawnWorker();
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let dead: Error | null = null;
  let receivedReply = false;

  const terminate = (err = new Error("sqlite-worker: connection closed")) => {
    if (dead) return;
    dead = err;
    for (const [, entry] of pending) entry.reject(err);
    pending.clear();
    // Помилка повідомлення сама по собі не зупиняє воркер. Він може
    // продовжувати тримати OPFS-пул вже після відмови всіх викликів.
    worker.terminate();
  };

  worker.onmessage = (event: MessageEvent<SqliteWorkerResponse>) => {
    const entry = pending.get(event.data.id);
    if (!entry) return;
    receivedReply = true;
    pending.delete(event.data.id);
    entry.resolve(event.data);
  };
  worker.onerror = (event) => {
    const message = event.message || "sqlite-worker: worker error";
    if (!receivedReply && !event.message) {
      event.preventDefault();
      terminate(new SqliteWorkerStartupError(message));
      return;
    }
    terminate(new Error(message));
  };
  worker.onmessageerror = () =>
    terminate(new Error("sqlite-worker: message could not be deserialized"));

  const send = (
    request: SqliteWorkerCall,
    timeoutMs?: number,
    onTimeout?: () => Error,
  ): Promise<SqliteWorkerResponse> => {
    if (dead) return Promise.reject(dead);
    const id = nextId++;
    return new Promise<SqliteWorkerResponse>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? null
          : setTimeout(() => {
              pending.delete(id);
              reject(
                onTimeout?.() ??
                  new Error(`sqlite-worker: ${request.kind} timed out`),
              );
            }, timeoutMs);
      const entry: Pending = {
        resolve: (response) => {
          if (timer) clearTimeout(timer);
          resolve(response);
        },
        reject: (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        },
      };
      pending.set(id, entry);
      try {
        worker.postMessage({ ...request, id } as SqliteWorkerRequest);
      } catch (err) {
        pending.delete(id);
        entry.reject(err);
      }
    });
  };

  const call = async <K extends RequestKind>(
    request: SqliteWorkerCall & { kind: K },
    timeoutMs?: number,
    onTimeout?: () => Error,
  ): Promise<ReplyFor<K>> => {
    const response = await send(request, timeoutMs, onTimeout);
    if (!response.ok) {
      throw new SqliteWorkerError(
        response.error.name,
        response.error.message,
        response.error.resultCode,
      );
    }
    const expected = request.kind === "openMemory" ? "open" : request.kind;
    if (response.kind !== expected) {
      throw new Error(
        `sqlite-worker: expected ${expected} reply, received ${response.kind}`,
      );
    }
    return response as ReplyFor<K>;
  };

  let opened: ReplyFor<"open" | "openMemory">;
  try {
    opened = await call(
      openRequest,
      openTimeoutMs,
      () => new SqliteWorkerOpenTimeoutError(),
    );
  } catch (err) {
    // Невдале відкриття — воркер більше ні для чого не потрібен. Лишити
    // його висіти означало б тримати потік і, можливо, OPFS-лок.
    terminate();
    throw err;
  }
  const { grewBy, imported } = opened.result;
  let batchSupported = opened.result.batch === true;

  return {
    dbName,
    grewBy,
    imported,
    async exec(sql) {
      await call({ kind: "exec", sql });
    },
    async run(sql, bind) {
      await call({ kind: "run", sql, bind });
    },
    get supportsBatch() {
      return batchSupported;
    },
    async batch(statements) {
      if (batchSupported) {
        try {
          await call({ kind: "batch", statements });
          return;
        } catch (err) {
          const unknownKind: SqliteWorkerUnknownKindName =
            "SqliteWorkerUnknownKind";
          if (!(err instanceof SqliteWorkerError && err.name === unknownKind))
            throw err;
          batchSupported = false;
        }
      }
      for (const statement of statements) {
        await call({ kind: "run", sql: statement.sql, bind: statement.bind });
      }
    },
    async all(sql, bind, rowMode) {
      const response = await call({ kind: "all", sql, bind, rowMode });
      return Array.from(response.rows);
    },
    async diagnostics() {
      try {
        return (await call({ kind: "diagnostics" })).result;
      } catch {
        // Діагностика не має права стати новим шляхом відмови.
        return null;
      }
    },
    async close() {
      // Після `wipe()` (воркер уже вбито) або повторного `close()` робити
      // нічого: без цього `close()` після `wipe()` кидав «connection closed».
      if (dead) return;
      try {
        await call({ kind: "close" }, TEARDOWN_TIMEOUT_MS);
      } finally {
        terminate();
      }
    },
    async prune(keep, force, sweep) {
      return (await call({ kind: "prune", keep, force, sweep })).result;
    },
    async wipe() {
      // Обробник `wipe` у воркері сам закриває БД і лише тоді робить
      // `unlink`, тож кликати його треба ДО `close()` (priv-05): `close()`
      // вбиває воркер, і наступний `wipe` відхилявся б як `dead`. Воркер
      // після стирання більше не потрібен — гасимо його (навіть якщо
      // стирання впало, щоб не лишати тримача OPFS-хендлів).
      try {
        await call({ kind: "wipe" }, TEARDOWN_TIMEOUT_MS);
      } finally {
        terminate();
      }
    },
  };
}
