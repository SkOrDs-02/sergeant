/**
 * Last validated: 2026-09-14
 * Status: Active
 *
 * Протокол між головним потоком і `sqliteWorker.ts` — стадія 1 спеки
 * [`sqlite-opfs-worker.md`](../../../../../docs/work/specs/sqlite-opfs-worker.md).
 *
 * AI-DANGER: цей файл містить ЛИШЕ типи. Жодного рантайм-коду, жодного
 * імпорту. Його читають обидва боки, а воркер збирається окремим entry —
 * тобто все, що сюди потрапить як значення, Rollup ЗДУБЛЮЄ у воркерний
 * бандл, а `size-limit` сумує всі емітовані чанки. Типи стираються на
 * білді й коштують нуль.
 *
 * Набір повідомлень навмисно повторює дві поверхні, які вже існують:
 * `{exec, run, all}` з `SqliteMigrationClient` і `run/all/values/get` із
 * `drizzle-orm/sqlite-proxy`. `get` тут немає — це `all` із зрізом першого
 * рядка на боці клієнта, а зайве повідомлення в протоколі означало б зайву
 * гілку у воркері.
 */

/**
 * Знімок старого kvvfs-сховища (`JsStorageDb("local")`) рівно в тому
 * вигляді, як воно лежить у `localStorage`: закодовані сторінки бази,
 * розмір і журнал. Формат кодування сторінок — внутрішня справа kvvfs;
 * головний потік його не розбирає, лише переносить.
 */
export interface KvvfsSnapshot {
  /** Значення `kvvfs-local-sz`: розмір бази в байтах. */
  readonly size: number;
  /** Значення `kvvfs-local-jrnl`, якщо є (журнал відкату). */
  readonly journal: string | null;
  /** Значення `kvvfs-local-1..N` по порядку номерів сторінок. */
  readonly pages: readonly string[];
}

/** Як воркер віддає рядки: масивами значень чи обʼєктами по іменах колонок. */
export type SqliteWorkerRowMode = "array" | "object";

/** Параметри прив'язки. Структурований клон вміє все, що приймає sqlite-wasm. */
export type SqliteWorkerBind = readonly unknown[];

/** Один стейтмент пакета `batch`: SQL із параметрами, без результату. */
export interface SqliteWorkerStatement {
  readonly sql: string;
  readonly bind: SqliteWorkerBind;
}

export type SqliteWorkerRequest =
  | {
      readonly id: number;
      readonly kind: "open";
      readonly dbName: string;
      readonly directory: string;
      readonly initialCapacity: number;
      readonly minFreeSlots: number;
      /**
       * Сирі записи старого kvvfs-сховища для перелиття (стадія 2). Якщо
       * задані і файл партиції ще не існує, воркер сам збирає з них файл
       * бази й імпортує його ПЕРЕД відкриттям.
       *
       * AI-CONTEXT: до 2026-11-18 головний потік відкривав kvvfs власною
       * копією sqlite-wasm і слав сюди вже готові байти. Ця копія важила
       * ~55 kB brotli у `vendor-sqlite` поверх такої самої у воркері
       * (PR-T1, рішення власника Б), тож тепер головний потік лише читає
       * рядки з `localStorage`, а SQLite лишається тільки тут.
       */
      readonly importKvvfs?: KvvfsSnapshot;
    }
  | {
      readonly id: number;
      /**
       * База `:memory:` у воркері — коли OPFS недоступний (немає
       * `FileSystemSyncAccessHandle` у воркері) або пул тримає інша
       * вкладка. Жодного сховища: дані живуть до кінця сторінки.
       */
      readonly kind: "openMemory";
    }
  | { readonly id: number; readonly kind: "exec"; readonly sql: string }
  | {
      readonly id: number;
      readonly kind: "run";
      readonly sql: string;
      readonly bind: SqliteWorkerBind;
    }
  | {
      readonly id: number;
      readonly kind: "all";
      readonly sql: string;
      readonly bind: SqliteWorkerBind;
      readonly rowMode: SqliteWorkerRowMode;
    }
  | {
      readonly id: number;
      /**
       * Пакет записів однією транзакцією (`BEGIN IMMEDIATE … COMMIT`).
       *
       * AI-CONTEXT: зʼєднання одне на всіх писарів (модулі, читач синку,
       * `kv_store`), тож `BEGIN`/`COMMIT` окремими повідомленнями ковтали б
       * чужі записи, що встигли між ними (див. коментар rel-11 у
       * `syncEngineReader.ts`). Пакет виконується у воркері синхронно, від
       * `BEGIN` до `COMMIT` без жодного `await`, тож чуже повідомлення між
       * його стейтментами вклинитись не може. Збій будь-якого стейтмента
       * відкочує весь пакет (FULL-20261129-FIZRUK-14: рядок і його оп у
       * `sync_op_outbox` лягають разом або не лягають зовсім).
       */
      readonly kind: "batch";
      readonly statements: readonly SqliteWorkerStatement[];
    }
  | {
      readonly id: number;
      readonly kind: "migrate";
      readonly checkSql: string;
      readonly sql: string;
      readonly insertSql: string;
      readonly name: string;
    }
  | { readonly id: number; readonly kind: "diagnostics" }
  | { readonly id: number; readonly kind: "close" }
  | { readonly id: number; readonly kind: "wipe" }
  | {
      readonly id: number;
      readonly kind: "prune";
      /** Імена файлів баз, які НЕ чіпаємо (активна й анонімна партиції). */
      readonly keep: readonly string[];
      /** Імена, що лишились після невдалого виходу: видаляємо безумовно. */
      readonly force: readonly string[];
      /**
       * Чи підмітати решту файлів (не `keep` і не `force`). `false`, коли
       * активна анонімна партиція: див. `cleanupOrphanSqliteFiles`.
       */
      readonly sweep: boolean;
    };

/** Підсумок прибирання осиротілих файлів баз (priv-05). */
export interface SqliteWorkerPruneResult {
  readonly removed: readonly string[];
  /** Осиротілі, але з недоставленою чергою (або нечитані): не чіпали. */
  readonly kept: readonly string[];
}

/** Заповненість SAH-пулу — те саме, що `readSqliteStorageDiagnostics()`. */
export interface SqliteWorkerDiagnostics {
  readonly capacity: number;
  readonly fileCount: number;
}

export interface SqliteWorkerOpenResult {
  readonly dbName: string;
  /** Скільки слотів пул доростив на відкритті; 0 — запасу вистачало. */
  readonly grewBy: number;
  readonly diagnostics: SqliteWorkerDiagnostics | null;
  /**
   * Чи справді відбувся імпорт старої бази. `false` означає або що знімка
   * не передавали, або що файл партиції вже існував — у другому випадку
   * імпорт затер би дані, які вже живуть в OPFS.
   */
  readonly imported: boolean;
  /**
   * Воркер уміє `batch`. Воркер старішої версії поля не має, і клієнт тоді
   * пакетів не шле взагалі: невідоме повідомлення той воркер мовчки
   * ігнорував, а виклик без таймауту висів би вічно.
   */
  readonly batch?: true;
  readonly migrate?: true;
}

/**
 * Імʼя помилки, якою воркер відповідає на невідомий `kind` (замість
 * мовчання). Клієнт за ним вимикає `batch` для зʼєднання.
 */
export type SqliteWorkerUnknownKindName = "SqliteWorkerUnknownKind";

/**
 * Помилка з іншого потоку. `Error` не переживає структурований клон, тож
 * переносимо руками — і разом із `resultCode`, бо саме він відрізняє
 * `SQLITE_IOERR` (10, переповнення сховища) від `SQLITE_CANTOPEN`
 * (14, переповнення пулу). Без нього діагностика знову стає здогадом.
 */
export interface SqliteWorkerErrorPayload {
  readonly name: string;
  readonly message: string;
  readonly resultCode: number | null;
}

export type SqliteWorkerResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: "open";
      readonly result: SqliteWorkerOpenResult;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: "all";
      readonly rows: readonly unknown[];
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: "diagnostics";
      readonly result: SqliteWorkerDiagnostics | null;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: "exec" | "run" | "migrate" | "batch" | "close" | "wipe";
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: "prune";
      readonly result: SqliteWorkerPruneResult;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: SqliteWorkerErrorPayload;
    };

/**
 * Запит без `id` — його проставляє клієнт.
 *
 * AI-NOTE: саме розподільна форма, а не `Omit<SqliteWorkerRequest, "id">`:
 * звичайний `Omit` над юніоном лишає тільки СПІЛЬНІ поля, тобто `sql` і
 * `dbName` просто зникають із типу.
 */
export type SqliteWorkerCall = SqliteWorkerRequest extends infer T
  ? T extends { readonly id: number }
    ? Omit<T, "id">
    : never
  : never;
