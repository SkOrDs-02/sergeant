/**
 * Last validated: 2026-12-29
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
 * AI-DANGER: після відкриття таймаутів на запити НЕМА і бути не має.
 * Транзакція на 1356 рядків — легітимно довга, і відхилити її по таймеру
 * означало б порвати запис посередині. Межу тут ставить смерть воркера, а
 * не годинник.
 */
import workerUrl from "./sqliteWorker?worker&url";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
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
  migrateAtomically?: SqliteMigrationClient["migrateAtomically"];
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
  /** Забути виклик без відповіді: сторінка йде в back/forward cache. */
  abandon: () => void;
};

/**
 * Відпускання OPFS-пулу, коли сторінка йде в back/forward cache.
 *
 * AI-CONTEXT: вхід через Google на iPhone (прод 2026-12-22 і 2026-12-29,
 * `SERGEANT-WEB-1V`). Сторінка зі входом іде на accounts.google.com, але
 * браузер її не знищує, а заморожує разом із воркером, який тримає
 * sync-хендли на весь пул. Нова сторінка після повернення дістає
 * `InvalidStateError` на кожній спробі, і довші паузи не рятують: лок живе,
 * доки замороженій сторінці не прийде кінець, тож і перезавантаження не
 * допомагало, лише повне закриття застосунку. Так само поводиться будь-який
 * вихід на чужий сайт (оплата, Сільпо).
 *
 * Тому на `pagehide` з `persisted` воркер вбивається одразу. Синхронно:
 * після обробника сторінка вже не виконує код, `close()` не дочекатись.
 * Обірвану транзакцію SQLite відкотить сама, як при звичайному закритті.
 *
 * AI-DANGER: виклики до вбитого воркера НЕ відхиляються, а висять. Помилка
 * тут порахувалась би журналу dual-write як невдала спроба запису
 * (`recordDualWriteFailure`), хоча запис просто дограє наступний бут. Висіти
 * їм недовго: повернення на цю сторінку (`pageshow` з `persisted`) одразу її
 * перезавантажує.
 */
const poolHolders = new Set<() => void>();
let pageCached = false;
let reloadOnReturn = false;

function onPageHide(event: PageTransitionEvent): void {
  if (!event.persisted) return;
  pageCached = true;
  if (poolHolders.size > 0) reloadOnReturn = true;
  for (const release of poolHolders) release();
  poolHolders.clear();
}

function onPageShow(event: PageTransitionEvent): void {
  if (!event.persisted) return;
  pageCached = false;
  if (reloadOnReturn) window.location.reload();
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
}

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
  if (pageCached) {
    // Хтось із пізніших обробників `pagehide` просить базу: відкрити її
    // означало б знову забрати пул у замерзлу сторінку.
    reloadOnReturn = true;
    return new Promise<never>(() => {});
  }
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
export function openSqliteMemoryInWorker(): Promise<SqliteWorkerConnection> {
  return connect(":memory:", { kind: "openMemory" }, OPEN_TIMEOUT_MS);
}

async function connect(
  dbName: string,
  openRequest: SqliteWorkerCall,
  openTimeoutMs: number,
): Promise<SqliteWorkerConnection> {
  const worker = spawnWorker();
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let dead: Error | null = null;
  let cached = false;

  const releasePool = () => {
    cached = true;
    for (const [, entry] of pending) entry.abandon();
    pending.clear();
    worker.terminate();
  };
  // `:memory:` пул не тримає, а вбити його воркер означало б стерти базу.
  if (openRequest.kind === "open") poolHolders.add(releasePool);

  const killAll = (err: Error) => {
    dead = err;
    poolHolders.delete(releasePool);
    for (const [, entry] of pending) entry.reject(err);
    pending.clear();
  };

  worker.onmessage = (event: MessageEvent<SqliteWorkerResponse>) => {
    const entry = pending.get(event.data.id);
    if (!entry) return;
    pending.delete(event.data.id);
    entry.resolve(event.data);
  };
  worker.onerror = (event) =>
    killAll(new Error(event.message || "sqlite-worker: worker error"));
  worker.onmessageerror = () =>
    killAll(new Error("sqlite-worker: message could not be deserialized"));

  const send = (
    request: SqliteWorkerCall,
    timeoutMs?: number,
    onTimeout?: () => Error,
  ): Promise<SqliteWorkerResponse> => {
    if (cached) return new Promise<never>(() => {});
    if (dead) return Promise.reject(dead);
    const id = nextId++;
    return new Promise<SqliteWorkerResponse>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? null
          : setTimeout(() => {
              pending.delete(id);
              reject(
                onTimeout ? onTimeout() : new Error("sqlite-worker: timed out"),
              );
            }, timeoutMs);
      pending.set(id, {
        resolve: (response) => {
          if (timer) clearTimeout(timer);
          resolve(response);
        },
        reject: (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        },
        abandon: () => {
          if (timer) clearTimeout(timer);
        },
      });
      worker.postMessage({ ...request, id } as SqliteWorkerRequest);
    });
  };

  const call = async (
    request: SqliteWorkerCall,
    timeoutMs?: number,
    onTimeout?: () => Error,
  ): Promise<SqliteWorkerResponse> => {
    const response = await send(request, timeoutMs, onTimeout);
    if (!response.ok) {
      throw new SqliteWorkerError(
        response.error.name,
        response.error.message,
        response.error.resultCode,
      );
    }
    return response;
  };

  let opened: SqliteWorkerResponse;
  try {
    opened = await call(
      openRequest,
      openTimeoutMs,
      () => new SqliteWorkerOpenTimeoutError(),
    );
  } catch (err) {
    // Невдале відкриття — воркер більше ні для чого не потрібен. Лишити
    // його висіти означало б тримати потік і, можливо, OPFS-лок.
    poolHolders.delete(releasePool);
    worker.terminate();
    throw err;
  }
  const grewBy = opened.ok && opened.kind === "open" ? opened.result.grewBy : 0;
  const imported =
    opened.ok && opened.kind === "open" ? opened.result.imported : false;
  let batchSupported =
    opened.ok && opened.kind === "open" && opened.result.batch === true;

  const terminate = () => {
    killAll(new Error("sqlite-worker: connection closed"));
    worker.terminate();
  };

  return {
    dbName,
    grewBy,
    imported,
    migrateAtomically:
      opened.ok && opened.kind === "open" && opened.result.migrate === true
        ? async (checkSql, sql, insertSql, name) => {
            await call({ kind: "migrate", checkSql, sql, insertSql, name });
          }
        : undefined,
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
      return response.ok && response.kind === "all"
        ? Array.from(response.rows)
        : [];
    },
    async diagnostics() {
      try {
        const response = await call({ kind: "diagnostics" });
        return response.ok && response.kind === "diagnostics"
          ? response.result
          : null;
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
        await call({ kind: "close" });
      } finally {
        terminate();
      }
    },
    async prune(keep, force, sweep) {
      const response = await call({ kind: "prune", keep, force, sweep });
      return response.ok && response.kind === "prune"
        ? response.result
        : { removed: [], kept: [] };
    },
    async wipe() {
      // Обробник `wipe` у воркері сам закриває БД і лише тоді робить
      // `unlink`, тож кликати його треба ДО `close()` (priv-05): `close()`
      // вбиває воркер, і наступний `wipe` відхилявся б як `dead`. Воркер
      // після стирання більше не потрібен — гасимо його (навіть якщо
      // стирання впало, щоб не лишати тримача OPFS-хендлів).
      try {
        await call({ kind: "wipe" });
      } finally {
        terminate();
      }
    },
  };
}
