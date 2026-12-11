import {
  sweepStaleTerminalOutbox,
  SYNC_V2_MAX_OPS_PER_PUSH,
  SYNC_V2_PULL_MAX_LIMIT,
} from "@sergeant/shared";
import type { RecoverDeadLetterTarget } from "@sergeant/db-schema/sqlite";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { webKVStore } from "@shared/lib/storage/storage";
import { resolveBootOriginDeviceId } from "./originDeviceReset";

// Статичний імпорт навмисно: `authClient` і так eager (статично тягнеться
// `AuthContext`-ом у entry-chunk). Подвійний static+dynamic імпорт змушував
// rolldown виносити `authClient` в окремий chunk із циклічною залежністю на
// entry — у Vercel-збірці це падало TDZ-крахом (`r is not a function`) і
// валило весь рендер у проді.
import { getSession } from "../auth/authClient";
import {
  claimDbOwnership,
  readDbOwnership,
  subscribeDbOwnership,
} from "../db/dbOwnership";

import { type ClockSkewReport, createClockSkewMonitor } from "./clockSkew";
import { classifyOutboxBootOutcome } from "./outboxBoot";
import { emitSyncOutboxChanged } from "./outboxChanged";
import { setOutboxEnqueueNudge } from "./outboxNudge";
import {
  createSyncEngineWriterRuntime,
  type SyncEngineWriterRuntime,
} from "./syncEngineWriter";
import {
  createSyncEngineReaderRuntime,
  type SyncEngineReaderRuntime,
} from "./syncEngineReader";
import { ensureModuleSchemas } from "./moduleSchemas";
import { scheduleBootBacklogNudge } from "./bootBacklogNudge";
import { recordOutboxPurgeNotice } from "./outboxPurgeNotice";
import { requeueFkViolationRejected } from "./requeueFkViolationRejected";
import { createSyncStreamConsumer } from "./syncStreamConsumer";
import { readPullSinceCursor } from "./syncOpCursor";
import { observeSyncSession } from "./syncSessionSignal";
import { captureManualExpenseConflict } from "./finykManualExpenseConflict";
import { settleSyncBootPending } from "./initialPullState";
import { createFinykPrefsRebuilder } from "./finykPrefsRebuild";

type RuntimeFactory = () => Promise<SyncEngineWriterRuntime>;
type ReaderRuntimeFactory = () => Promise<SyncEngineReaderRuntime>;

/**
 * `lww_conflict` — штатний результат last-write-wins: сервер уже має свіжішу
 * версію рядка, локальна операція просто програла. Решта термінальних причин
 * означає, що дані НЕ доїхали і самі не доїдуть.
 */
export const BENIGN_REJECT_REASONS: ReadonlySet<string> = new Set([
  "lww_conflict",
]);

/**
 * Термінальний reject у outbox довго був повністю німим: рядок отримував
 * `status='rejected'` у локальному SQLite і на цьому все — ні логу, ні Sentry.
 * Саме через це розлад типів PK у Рутині (`hab_<uuid>` проти `uuid`-колонки)
 * прожив від 2026-07-24 до 2026-08-01: сервер сумлінно писав
 * `sync_v2_apply_failed` і крутив `sync_op_log_apply_total`, а на клієнті
 * ніхто нічого не бачив. Див. `docs/work/specs/audits/web-qa-pre-beta.md`.
 *
 * `syncV2.pushLoop` навмисно лишається без обсервабіліті (це переносний
 * примітив), тож звітуємо тут — у місці, де рантайм збирається для вебу.
 */
function reportTerminalRejection(
  id: number,
  reason: string,
  meta?: { readonly table: string; readonly op: string },
  clock?: { readonly skewMs: number | null },
): void {
  // `lww_conflict` benign лише доки годинник пристрою в нормі: при
  // виміряному зсуві це вже не «сервер мав свіжіше», а «цей пристрій
  // програє все» — див. `clockSkew.ts`.
  if (BENIGN_REJECT_REASONS.has(reason) && clock === undefined) return;
  void (async () => {
    try {
      const { logger } = await import("@shared/lib");
      void import("./outdatedPrompt").then((m) => m.promptRefresh(reason));
      logger.warn("[sync] outbox op rejected terminally", {
        id,
        reason,
        table: meta?.table,
        op: meta?.op,
        clockSkewMs: clock?.skewMs,
      });
      const { captureException } = await import("../observability/sentry");
      // Таблиця й тип операції — в ЗАГОЛОВОК помилки, не лише в теги:
      // Sentry групує issue за текстом, тож без цього відхилення різних
      // сутностей злипаються в одну issue, і в ній видно причину без
      // предмета. Саме так `SERGEANT-WEB-Q` («tombstoned», 25 юзерів)
      // мовчав про те, що йдеться про finyk і про undo.
      //
      // `row` (payload) не логуємо й не шлемо: там суми, назви й нотатки
      // користувача (Hard Rule #21).
      const subject = meta ? `${meta.table}.${meta.op}` : "unknown";
      captureException(
        new Error(`sync outbox op rejected: ${reason} (${subject})`),
        {
          tags: {
            area: "sync",
            reject_reason: reason,
            sync_table: meta?.table ?? "unknown",
            sync_op: meta?.op ?? "unknown",
          },
        },
      );
    } catch {
      /* обсервабіліті ніколи не має ламати шлях запису */
    }
  })();
}

export interface BootSyncEngineWriterOptions {
  readonly createRuntime?: RuntimeFactory;
  readonly captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
}

let runtime: SyncEngineWriterRuntime | null = null;
let inFlight: Promise<SyncEngineWriterRuntime | null> | null = null;

export function getSyncEngineWriter(): SyncEngineWriterRuntime | null {
  return runtime;
}

export function bootSyncEngineWriter(
  options: BootSyncEngineWriterOptions = {},
): Promise<SyncEngineWriterRuntime | null> {
  if (runtime) return Promise.resolve(runtime);
  if (inFlight) return inFlight;

  const createRuntime = options.createRuntime ?? createDefaultRuntime;
  const captureException = options.captureException;

  // Синк у вкладці-послідовнику не має куди писати: персистентний стор
  // тримає лідер, а тут база памʼятєва й одноразова. Заміряно в проді
  // 2026-09-22 (SERGEANT-WEB-1A): така вкладка тягнула операції з сервера
  // й відхиляла їх усі - 12 подій за 4 секунди, 77 за добу, усі з тегом
  // `sqlite.vfs: memory`. Дані від цього не псувались (`markRejected`
  // пише лише в локальну базу), але це чистий шум, трафік і батарея.
  inFlight = claimDbOwnership()
    .then((owner) => (owner === "follower" ? null : createRuntime()))
    .then((created) => {
      if (!created) return null;
      runtime = created;
      runtime.start();
      // Лідерство можна віддати кнопкою «Працювати тут» уже після старту.
      // Тоді база закривається під рантаймом, тож його треба зупинити, а не
      // лишати тікати в порожнечу.
      stopWhenFollower(created);
      // Аутбокс-нудж: свіжий enqueue штовхає push негайно замість
      // очікування ~30-секундного тіку. Реєструємо ПІСЛЯ `start()`, щоб
      // нудж ніколи не прилетів у неармований scheduler.
      setOutboxEnqueueNudge(() => created.notifyEnqueued());
      // Черга, що вже чекає на старті, їде одразу (`bootBacklogNudge.ts`).
      scheduleBootBacklogNudge(created, () => runtime === created);
      return runtime;
    })
    .catch((error: unknown) => {
      captureException?.(error, { scope: "sync-v2-writer-boot" });
      return null;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

/** Те саме для reader-а: він тримає власний інтервал догону. */
function stopReaderWhenFollower(created: SyncEngineReaderRuntime): void {
  const unsubscribe = subscribeDbOwnership(() => {
    if (readDbOwnership() !== "follower") return;
    unsubscribe();
    readerRuntime = null;
    created.stop();
  });
}

/** Зупиняє рантайм, щойно ця вкладка перестала бути власником бази. */
function stopWhenFollower(created: SyncEngineWriterRuntime): void {
  const unsubscribe = subscribeDbOwnership(() => {
    if (readDbOwnership() !== "follower") return;
    unsubscribe();
    runtime = null;
    setOutboxEnqueueNudge(null);
    created.stop();
  });
}

export function __resetSyncEngineWriterForTests(): void {
  runtime?.stop();
  runtime = null;
  inFlight = null;
  setOutboxEnqueueNudge(null);
  readerRuntime?.stop();
  readerRuntime = null;
  readerInFlight = null;
  readerPauses = 0;
  readerPauseRelease = null;
  readerPauseReady = Promise.resolve();
}

export interface BootSyncEngineReaderOptions {
  readonly createRuntime?: ReaderRuntimeFactory;
  readonly captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
}

let readerRuntime: SyncEngineReaderRuntime | null = null;
let readerInFlight: Promise<SyncEngineReaderRuntime | null> | null = null;

export function getSyncEngineReader(): SyncEngineReaderRuntime | null {
  return readerRuntime;
}

/**
 * Пауза reader-а на рівні singleton (`data-46`, рев'ю #1631): на час
 * перемикання активної SQLite-партиції. На відміну від
 * `getSyncEngineReader()?.pause()`, діє і на reader, що саме бутиться або
 * буде створений під час паузи: `bootSyncEngineReader` ставить його на
 * паузу ДО `start()`, тож перший тік нічого не запише. Паузи вкладаються,
 * повернута функція знімає лише свою.
 */
let readerPauses = 0;
let readerPauseRelease: (() => void) | null = null;
let readerPauseReady: Promise<void> = Promise.resolve();

function pauseRuntime(runtime: SyncEngineReaderRuntime): void {
  const ready = runtime.pause().then((release) => {
    if (readerPauses > 0) readerPauseRelease = release;
    else release();
  });
  readerPauseReady = ready.catch(() => undefined);
}

export async function pauseSyncEngineReader(): Promise<() => void> {
  readerPauses += 1;
  if (readerPauses === 1 && readerRuntime) pauseRuntime(readerRuntime);
  await readerPauseReady;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    readerPauses -= 1;
    if (readerPauses === 0) {
      readerPauseRelease?.();
      readerPauseRelease = null;
    }
  };
}

export function bootSyncEngineReader(
  options: BootSyncEngineReaderOptions = {},
): Promise<SyncEngineReaderRuntime | null> {
  if (readerRuntime) return Promise.resolve(readerRuntime);
  if (readerInFlight) return readerInFlight;

  const createRuntime = options.createRuntime ?? createDefaultReaderRuntime;
  const captureException = options.captureException;

  // Та сама причина, що й для writer-а нижче: у вкладці-послідовнику база
  // памʼятєва, і догін курсора тягне туди весь оп-лог, щоб усе відхилити.
  // Саме reader робить `/api/v2/sync/pull` - заміряно 2026-09-23 на
  // планшеті: 51 запит за 80 секунд із вкладки, яка нічого не показує.
  readerInFlight = claimDbOwnership()
    .then((owner) => (owner === "follower" ? null : createRuntime()))
    .then((created) => {
      if (!created) {
        // Вкладка-послідовник: pull робить лідер, тут «Завантажую…» не буде.
        settleSyncBootPending();
        return null;
      }
      readerRuntime = created;
      // Пауза, взята, поки reader бутився, має діяти і на нього — до start().
      if (readerPauses > 0) pauseRuntime(created);
      readerRuntime.start();
      stopReaderWhenFollower(created);
      return readerRuntime;
    })
    .catch((error: unknown) => {
      captureException?.(error, { scope: "sync-v2-reader-boot" });
      settleSyncBootPending();
      return null;
    })
    .finally(() => {
      readerInFlight = null;
    });

  return readerInFlight;
}

async function createDefaultReaderRuntime(): Promise<SyncEngineReaderRuntime> {
  const shared = await createSyncSharedContext();
  const pullIntervalMs = randomizeIntervalMs(60_000, 0.2);

  const reader = createSyncEngineReaderRuntime({
    pull: (since, opts) =>
      shared.apiClient.syncV2.pullV2(since, {
        limit: opts.limit,
        originDeviceId: opts.originDeviceId,
      }),
    // Журнал обрізано нижче курсора (`410 sync_cursor_expired`): копію
    // відновлює знімок (`snapshotRestore.ts`). Ендпоінт за серверним
    // прапорцем `SYNC_SNAPSHOT_ENABLED`; 410 буває лише за увімкненої чистки
    // журналу (`SYNC_OP_LOG_APPLIED_RETENTION_DAYS`, ADR-0105 §2).
    snapshot: (opts) => shared.apiClient.syncV2.snapshotV2(opts),
    // Схеми модулів до першого pull: без них оп у ще не створену таблицю
    // губився назавжди (`moduleSchemas.ts`).
    resolveClient: async () => {
      const client = await shared.resolveClient();
      await ensureModuleSchemas(client);
      return client;
    },
    // data-04: `null` тут означає «вийшов», а reader на `null` скидає прапор
    // «початковий pull завершено». Тимчасовий збій `getSession` (офлайн, 5xx)
    // теж дає `data: null`, але виходом не є: кидаємо, тож тік падає, а прапор
    // лишається. Writer тримає `shared.resolveUserId` (там `null` = порожній drain).
    resolveUserId: async () => {
      const session = await getSession();
      const status = (session.error as { status?: number } | null)?.status;
      if (session.error && !session.data && status !== 401 && status !== 403) {
        throw new Error("sync reader: session lookup failed");
      }
      return session.data?.user?.id ?? null;
    },
    originDeviceId: shared.originDeviceId,
    setInterval: (handler, ms) => window.setInterval(handler, ms),
    clearInterval: (handle) => window.clearInterval(handle as number),
    eventTarget: window,
    intervalMs: pullIntervalMs,
    // Стеля роуту (`SYNC_V2_PULL_MAX_LIMIT`), а не дефолт схеми.
    //
    // AI-CONTEXT: на сотні по 100 догін порожнього курсора коштує стільки
    // запитів, скільки в акаунті операцій, поділити на сто. Прод
    // 2026-09-21: `sync_op_log` на 46 тисяч рядків = ~460 запитів проти
    // бюджету 60/хв, тобто 429 гарантовано — і крок `pull-before`
    // анонімної міграції падав щоразу. Пʼятсот дає ~92 запити на той
    // самий догін. Рейт-ліміт це не скасовує (`rateLimitWaitMs` у
    // `syncEngineReader.ts` доводить прохід до кінця), але вкорочує його
    // вп'ятеро.
    limit: SYNC_V2_PULL_MAX_LIMIT,
    captureException: shared.captureException,
  });

  // Стрім - швидкий шлях перед польовим pull: сигнал «на сервері є нове».
  // Прапорець на сервері (`SYNC_V2_STREAM_ENABLED`) вимкнений - споживач
  // отримує 404 і мовчить до наступної довгої спроби.
  const stream = createSyncStreamConsumer({
    url: syncStreamUrl(),
    originDeviceId: shared.originDeviceId,
    getSince: async () => {
      const userId = await shared.resolveUserId();
      if (!userId) return null;
      return readPullSinceCursor(await shared.resolveClient(), userId);
    },
    onSignal: () => {
      void reader.pullOnce().catch(() => {
        /* reader already reported this; its next tick retries */
      });
    },
    captureException: shared.captureException,
  });

  return {
    start: () => {
      reader.start();
      stream.start();
    },
    stop: () => {
      stream.stop();
      reader.stop();
    },
    pullOnce: () => reader.pullOnce(),
    pause: () => reader.pause(),
  };
}

/**
 * Не `apiUrl()`: той версіонує `/api/*` у `/api/v1/*`, а стрім живе на
 * `/api/v2/sync/stream` (як і `/pull` в api-client).
 */
function syncStreamUrl(): string {
  const raw = import.meta.env["VITE_API_BASE_URL"];
  const base = typeof raw === "string" ? raw.trim().replace(/\/$/, "") : "";
  return `${base}/api/v2/sync/stream`;
}

interface SyncSharedContext {
  readonly resolveClient: () => Promise<SqliteMigrationClient>;
  readonly resolveUserId: () => Promise<string | null>;
  /** Власник активної партиції SQLite; локальне читання, без мережі. */
  readonly readPartitionUserId: () => string | null;
  readonly originDeviceId: string;
  readonly apiClient: typeof import("@shared/api").apiClient;
  readonly dbSchema: typeof import("@sergeant/db-schema/sqlite");
  readonly captureException: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
  readonly addBreadcrumb: (
    breadcrumb: import("./syncEngineWriter.js").SentryBreadcrumb,
  ) => void;
  readonly onOutboxQuarantine: (event: {
    readonly id: number;
    readonly tableName: string;
    readonly op: string;
    readonly reason: string;
  }) => void;
  readonly writerIntervalMs: number;
}

async function createSyncSharedContext(): Promise<SyncSharedContext> {
  if (typeof window === "undefined") {
    throw new Error("sync v2 writer boot requires a browser window");
  }

  const [
    { getSqliteDb, readActiveSqliteUserId },
    { apiClient },
    sentry,
    dbSchema,
    { migrateOutboxSchema },
  ] = await Promise.all([
    import("../db/sqlite"),
    import("@shared/api"),
    import("../observability/sentry"),
    import("@sergeant/db-schema/sqlite"),
    import("./outboxSchema"),
  ]);

  // `sync_op_outbox` лежить у `ROUTINE_CLIENT_MIGRATIONS` (історично —
  // створене у `001_routine_spike.sql` як перша таблиця SPIKE-у). Раніше
  // воно матеріалізувалося лише після того, як юзер відкривав routine-tab
  // (там `migrateRoutine` бігає у `sqliteReadBoot`). Але `bootSyncEngineWriter`
  // фає 30s-інтервал `drain` із `main.tsx` ще до того, як юзер взагалі
  // зайде на сторінку — і `SELECT … FROM sync_op_outbox` валив `no such
  // table` у Sentry (WEB-A, 2026-05-07). Прогон міграцій тут — idempotent
  // (`__migrations` ledger), тож повторні виклики на вже-мігровану БД
  // — no-op. Тримаємо `await` всередині `createDefaultRuntime`, щоб
  // `bootSyncEngineWriter`-овий catch-all обгортав і цей шлях.
  //
  // Перед самим прогоном — `repairPartialOutboxMigration`. Audit
  // `docs/audits/2026-05-07-app-audit.md` §A1 показав, що частина
  // sqlite-wasm OPFS-клієнтів зависла у corrupted post-002 стейті
  // (`sync_op_outbox_legacy` лишився, `sync_op_outbox` зник). Звичайний
  // re-run runner-а на такому DB вилітає на першому ALTER 002-ї.
  // Helper — idempotent: на здоровій або свіжій БД — no-op.
  //
  // Кожен boot тегує `outbox.boot.outcome` у Sentry
  // (`fresh|already_present|repaired|failed`) + `outbox.boot.legacy_seen`
  // — це робить регресію SERGEANT-WEB-A прямо filter-able у saved
  // search-і навіть якщо помилка прилітає не у самому boot-у, а
  // через 30 секунд у періодичному drain-і (тег глобальний, тож
  // успадковується усіма наступними events у сесії).

  // КРИТИЧНО: клієнт НЕ можна захопити один раз на boot. `main.tsx`
  // викликає `bootSyncEngineWriter` до того, як `AuthContext` резолвить
  // сесію, тож boot-овий `getSqliteDb()` відкриває **anon**-партицію.
  // Пізніше гейт переносу (`switchSqliteUser(userId)`) ЗАКРИВАЄ цей handle і перемикає
  // синглтон на per-user БД — куди dual-write і кладе outbox-рядки.
  // Захоплений client лишався б навічно прикутим до закритої anon-БД:
  // drain читав би порожнечу (або кидав на закритому handle) і жоден
  // push не відбувався б. Тому кожна операція runtime-у резолвить
  // живий handle через `resolveClient()`; підготовка схеми (repair +
  // migrations + sweep) кешується per-handle у WeakMap і повторюється
  // лише після зміни партиції.
  const prepCache = new WeakMap<
    Awaited<ReturnType<typeof getSqliteDb>>,
    Promise<SqliteMigrationClient>
  >();

  const prepareClient = async (
    db: Awaited<ReturnType<typeof getSqliteDb>>,
  ): Promise<SqliteMigrationClient> => {
    const client = db.migrationClient();

    // Pre-state snapshot: перед першим write-ом у схему фіксуємо що
    // саме було на диску. Розрізняємо "вже-мігрована БД" vs "свіжий
    // user" vs "post-002 corruption" — інакше всі три зливаються
    // в один тег і diagnostic value губиться.
    let hadLegacy = false;
    try {
      const initialTables = await client.all<{ name: string }>(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name IN ('sync_op_outbox', 'sync_op_outbox_legacy')`,
      );
      const hadOutbox = initialTables.some((r) => r.name === "sync_op_outbox");
      hadLegacy = initialTables.some((r) => r.name === "sync_op_outbox_legacy");

      const repaired = await dbSchema.repairPartialOutboxMigration(client, {
        ledgerTable: dbSchema.ROUTINE_MIGRATIONS_TABLE,
      });
      if (repaired.recovered) {
        sentry.addSentryBreadcrumb({
          category: "storage",
          level: "warning",
          message:
            "sqlite: recovered sync_op_outbox from partial 002 migration",
        });
      }

      // Спільний серіалізований мігратор, а не власний `runMigrations`: на
      // свіжій партиції ті самі файли одночасно ганяють бут Рутини й перший
      // запис у чергу (`outboxSchema.ts`).
      await migrateOutboxSchema(client);

      // Post-migration smoke check: if `sync_op_outbox` is still missing
      // after the runner returned, something deeper than the
      // post-002 corruption is wrong (e.g. a brand-new failure mode in
      // sqlite-wasm). Throw a typed error here so the
      // `bootSyncEngineWriter`-owy catch-all routes it to Sentry with a
      // breadcrumb instead of letting the periodic drain surface a raw
      // `SQLITE_ERROR: no such table` 30s later (the original WEB-A
      // shape).
      const presentTables = await client.all<{ name: string }>(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name = 'sync_op_outbox'`,
      );
      if (presentTables.length === 0) {
        throw new Error(
          "sync_op_outbox missing after running ROUTINE_CLIENT_MIGRATIONS — " +
            "client SQLite did not converge on the expected schema",
        );
      }

      sentry.setSentryTag(
        "outbox.boot.outcome",
        classifyOutboxBootOutcome({ hadOutbox, recovered: repaired.recovered }),
      );
      sentry.setSentryTag("outbox.boot.legacy_seen", String(hadLegacy));
    } catch (err) {
      // Tagging *before* re-throwing is intentional: the
      // `bootSyncEngineWriter` catch arm forwards to
      // `captureException`, and the global tag we set here ends up on
      // that event (and any later events in the same session). Saved
      // search `outbox.boot.outcome:failed` therefore catches both the
      // direct boot exception and any downstream
      // `no such table: sync_op_outbox` surfaced by callers that ran
      // before this boot resolved.
      sentry.setSentryTag("outbox.boot.outcome", "failed");
      sentry.setSentryTag("outbox.boot.legacy_seen", String(hadLegacy));
      throw err;
    }

    // Boot-time retention sweep: drop terminal `sync_op_outbox` rows
    // (dead_letter / rejected / quarantined) older than the TTL window so
    // the client DLQ cannot grow unbounded on a device that never
    // reconnects cleanly (docs/audits/2026-08-XX-sync-engine-roast.md).
    // Best-effort — `sweepStaleTerminalOutbox` swallows purge errors so a
    // maintenance failure never blocks the writer boot; a non-zero purge
    // emits a `sync_op_outbox.retention` breadcrumb for the Grafana
    // counter (same pattern as the quarantine breadcrumb below).
    //
    // PR-T2 (2026-09-13 product review, "Тиха втрата даних"): the purge
    // used to be entirely invisible to the user — `deadLetter`/`rejected`
    // pills in `SyncStatusSheet` simply dropped to zero along with the
    // rows they counted. `recordOutboxPurgeNotice` durably records the
    // count so the sheet can surface "N old records were removed" the
    // next time it renders, even though this sweep itself runs long
    // before any UI mounts.
    const purgedCount = await sweepStaleTerminalOutbox({
      purge: () =>
        dbSchema.purgeStaleTerminalOutbox(client, {
          olderThanDays: dbSchema.SYNC_OP_OUTBOX_STALE_TTL_DAYS,
        }),
      addBreadcrumb: sentry.addSentryBreadcrumb,
      captureException: (error, context) =>
        sentry.captureException(
          error,
          context !== undefined ? { extra: context } : undefined,
        ),
    });
    recordOutboxPurgeNotice(purgedCount);

    // data-01: оп-и, відхилені старим сервером як `fk_violation` за «чужим
    // рядком» (до PK `(user_id, id)`), ставимо в чергу ще раз. Best-effort.
    // Скоуп - власник партиції, а не сесія: стан і рядки належать файлу.
    const partitionUserId = readActiveSqliteUserId();
    try {
      if (partitionUserId !== null) {
        await requeueFkViolationRejected(client, partitionUserId);
      }
    } catch (err) {
      sentry.addSentryBreadcrumb({
        category: "storage",
        level: "warning",
        message: `sync_op_outbox fk_violation requeue failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }

    return client;
  };

  const resolveClient = (): Promise<SqliteMigrationClient> =>
    getSqliteDb().then((db) => {
      let prep = prepCache.get(db);
      if (!prep) {
        prep = prepareClient(db);
        prepCache.set(db, prep);
        // A failed prep must not poison the cache — drop it so the next
        // tick retries (mirrors the original "boot throws → next boot
        // retries" semantics, but per partition handle).
        prep.catch(() => prepCache.delete(db));
      }
      return prep;
    });

  // Boot-time prep keeps the original fail-fast contract: a broken
  // schema still rejects `createDefaultRuntime`, so the
  // `bootSyncEngineWriter` catch-all tags + reports it exactly as before.
  await resolveClient();

  // Per-tick userId resolver. The runtime itself is user-agnostic; the
  // drain wrapper closes over `authClient.getSession()` to scope reads
  // to the currently signed-in user (Hard finding T3#2: prevents
  // shared-device session-swap from pushing user A's queued ops under
  // user B's session cookie). When no user is signed in we return an
  // empty drain — the next tick will try again.
  //
  // `sec-18`: той самий виклик ще й запамʼятовує «сесії немає» для UI
  // (`syncSessionSignal.ts`), бо інакше порожній drain нічого не каже людині.
  const resolveUserId = async (): Promise<string | null> =>
    observeSyncSession(await getSession());

  // Stable per-install device id. Without this, every push lands on
  // the server with `origin_device_id = NULL`, and the pull/SSE filter
  // `WHERE origin_device_id IS DISTINCT FROM $3` with $3=NULL drops
  // every NULL-origin row (PG semantics: `NULL IS DISTINCT FROM NULL`
  // is FALSE). The id is persisted under
  // `STORAGE_KEYS.SYNC_ORIGIN_DEVICE_ID` via `webKVStore` so it
  // survives reloads, deploys, and the SQLite warm-cache hydration
  // (pre-bootstrap reads fall through to `localStorage`).
  // Після стирання локальних даних (вихід, втрата сесії) старт видає НОВИЙ
  // id: старий лежить в анонімному KV, куди чистка не дістає
  // (`originDeviceReset.ts`).
  const originDeviceId = resolveBootOriginDeviceId(webKVStore);
  sentry.setSentryTag("sync.origin_device_id_present", "true");

  const writerIntervalMs = randomizeIntervalMs(30_000, 0.2);

  const onOutboxQuarantine = (event: {
    readonly id: number;
    readonly tableName: string;
    readonly op: string;
    readonly reason: string;
  }): void => {
    sentry.addSentryBreadcrumb({
      category: "sync",
      level: "warning",
      message: `sync_op_outbox.quarantine id=${event.id} table=${event.tableName} op=${event.op} reason=${event.reason}`,
    });
    // Breadcrumb-а МАЛО: він спливає у Sentry лише разом із якоюсь
    // іншою захопленою подією, а карантин нічого не кидає — тому
    // де-факто ми про нього не дізнавались ніколи. А це втрата запису
    // користувача: карантинний рядок не показує банер (`SyncStatusCounts`
    // знає лише pending/rejected/dead_letter) і не бере `recoverDeadLetter`.
    //
    // Аудит шару даних 2026-08-05, рішення власника: спершу почати ЦЕ
    // БАЧИТИ, і вже за даними вирішувати, чи потрібен UI відновлення.
    // Тому окрема подія, а не лише хлібна крихта. Разом із нею
    // `SYNC_OP_OUTBOX_PURGEABLE_STATUSES` більше не дає TTL-замітачу
    // стирати карантин, тож рядок лишається на диску для розслідування.
    //
    // Шуму не боїмось: карантин — це нерозбірливий payload, подія
    // структурно рідкісна. Якщо виявиться, що вона часта, це і є та
    // відповідь, заради якої логування додано.
    sentry.captureException(
      new Error(`sync_op_outbox quarantined: ${event.reason}`),
      {
        extra: {
          outboxRowId: event.id,
          tableName: event.tableName,
          op: event.op,
          reason: event.reason,
        },
      },
    );
  };

  const captureException = (
    error: unknown,
    context?: Record<string, unknown>,
  ) =>
    sentry.captureException(
      error,
      context !== undefined ? { extra: context } : undefined,
    );

  return {
    resolveClient,
    resolveUserId,
    readPartitionUserId: readActiveSqliteUserId,
    originDeviceId,
    apiClient,
    dbSchema,
    captureException,
    addBreadcrumb: sentry.addSentryBreadcrumb,
    onOutboxQuarantine,
    writerIntervalMs,
  };
}

/**
 * Один звіт за сесію на кожен сигнал `clockSkew.ts`: warn у лог + Sentry
 * issue з передметом у заголовку (за тим самим правилом групування, що й у
 * `reportTerminalRejection`). Payload-ів тут немає — лише числа.
 */
function reportClockSkew(report: ClockSkewReport): void {
  void (async () => {
    try {
      const { logger } = await import("@shared/lib");
      logger.warn("[sync] device clock skew signal", {
        kind: report.kind,
        skewMs: report.skewMs,
        streak: report.streak,
      });
      const { captureException } = await import("../observability/sentry");
      const subject =
        report.kind === "skew"
          ? `device clock skew ${Math.round((report.skewMs ?? 0) / 60_000)} min`
          : `lww_conflict streak ${report.streak}`;
      captureException(new Error(`sync clock: ${subject}`), {
        tags: { area: "sync", reason: report.kind },
      });
    } catch {
      /* observability must never break sync */
    }
  })();
}

async function createDefaultRuntime(): Promise<SyncEngineWriterRuntime> {
  const shared = await createSyncSharedContext();
  const clock = createClockSkewMonitor({ report: reportClockSkew });

  // The scheduler serializes ticks. Resolve a fresh handle for each drain,
  // then keep all its receipts on that handle even after an account switch.
  let drainedClient: SqliteMigrationClient | null = null;
  const receiptClient = (): SqliteMigrationClient => {
    if (!drainedClient) throw new Error("sync receipt without a drained batch");
    return drainedClient;
  };

  const fpr = createFinykPrefsRebuilder(shared);
  let pushedSincePull = false;
  return createSyncEngineWriterRuntime({
    pushDeps: {
      drain: async (options) => {
        const userId = await shared.resolveUserId();
        if (!userId) return [];
        drainedClient = await shared.resolveClient();
        return shared.dbSchema.drainSyncOpOutbox(drainedClient, {
          ...options,
          userId,
          onQuarantine: shared.onOutboxQuarantine,
        });
      },
      push: async (ops, options) => {
        const response = await shared.apiClient.syncV2.pushV2(ops, options);
        clock.noteServerNow(response.server_now);
        return response;
      },
      markSuccess: async (id) => {
        clock.noteOutcome(null);
        return shared.dbSchema.markOutboxSuccess(receiptClient(), id);
      },
      markSuccessBatch: async (ids) => {
        await shared.dbSchema.markOutboxSuccessBatch(receiptClient(), ids);
      },
      onBatchedSuccess: () => clock.noteOutcome(null),
      markRetry: async (id, plan) =>
        shared.dbSchema.markOutboxRetry(receiptClient(), id, plan),
      markRejected: async (id, reason, meta) => {
        clock.noteOutcome(reason);
        const skew = clock.isSkewed() ? { skewMs: clock.skewMs() } : undefined;
        reportTerminalRejection(id, reason, meta, skew);
        await captureManualExpenseConflict(receiptClient(), id, reason, meta);
        return shared.dbSchema.markOutboxRejected(receiptClient(), id, reason);
      },
      // data-51: сервер обрізав мітку пристрою, що поспішає; без цього рядок
      // тримав би мітку з майбутнього й відкидав пізніші чужі правки.
      adoptStoredClientTs: async (row, storedClientTs) => {
        const { adoptStoredClientTs } = await import("./adoptStoredClientTs");
        await adoptStoredClientTs(receiptClient(), {
          table: row.table,
          op: row.op,
          row: row.row,
          sentClientTs: row.clientTs,
          storedClientTs,
        });
      },
      planRetry: shared.dbSchema.planRetry,
      now: () => new Date(),
      jitterMs: () => Math.random() * shared.dbSchema.SYNC_OP_JITTER_WINDOW_MS,
      // Без цього тик у режимі польоту / метро палить спробу кожному
      // рядку черги, і за 10-15 хвилин уся черга стає `dead_letter`,
      // яку оживляє лише ручний тап. Контракт і межі довіри до
      // `navigator.onLine` — у докстрінгу `isOnline` (`syncV2.pushLoop.ts`).
      isOnline: () => navigator.onLine,
    },
    setInterval: (handler, ms) => window.setInterval(handler, ms),
    clearInterval: (handle) => window.clearInterval(handle as number),
    eventTarget: window,
    // `rejected` у лічильнику і в списку — ОДНА множина: `lww_conflict`
    // виключено з обох тим самим списком, що й у `reportTerminalRejection`
    // (це не втрата даних, людині його показувати нема за що). Інакше пілюля
    // казала б «2 записи не прийнято» над порожнім `SyncRejectedList`.
    // Скоуп власника: на kvvfs партиції акаунтів ділять один стор, і без
    // нього людина бачила б чужу чергу. Власник береться з активної партиції,
    // а не з `getSession`: лічильник показує локальну чергу, і без мережі
    // (офлайн холодний старт) запит сесії лишав би його порожнім.
    getStatus: async () => {
      const userId = shared.readPartitionUserId() ?? undefined;
      const client = await shared.resolveClient();
      const counts = await shared.dbSchema.countOutboxByStatus(client, {
        userId,
      });
      const rejected = await shared.dbSchema.countRejectedOutbox(client, {
        excludeReasons: [...BENIGN_REJECT_REASONS],
        userId,
      });
      return { ...counts, rejected };
    },
    // PR-T2: попередження ДО TTL-чистки. Той самий скоуп і той самий
    // список безпечних причин, що в `getStatus`, тож прогноз не рахує
    // рядків, яких людина не бачить у лічильниках.
    getPurgeForecast: async () => {
      const userId = shared.readPartitionUserId() ?? undefined;
      return shared.dbSchema.forecastStaleTerminalOutboxPurge(
        await shared.resolveClient(),
        { excludeRejectReasons: [...BENIGN_REJECT_REASONS], userId },
      );
    },
    listRejected: async () => {
      const userId = shared.readPartitionUserId() ?? undefined;
      return shared.dbSchema.listRejectedOutbox(await shared.resolveClient(), {
        excludeReasons: [...BENIGN_REJECT_REASONS],
        userId,
      });
    },
    // Скоуп власника домішуємо тут, бо тільки цей шар знає сесію. Без
    // нього `{ all: true }` оживляв dead-letter-рядки ВСІХ локальних
    // акаунтів: на kvvfs-фолбеку партиції ділять один фізичний файл.
    // Немає користувача — немає чого оживляти (той самий контракт, що в
    // `drain` вище).
    recoverDeadLetter: async (target: RecoverDeadLetterTarget) => {
      const userId = await shared.resolveUserId();
      if (!userId) return { recovered: [], skipped: [] };
      const client = await shared.resolveClient();
      return shared.dbSchema.recoverDeadLetter(
        client,
        target.all === true
          ? { all: true, userId }
          : { ids: target.ids, userId },
      );
    },
    addBreadcrumb: shared.addBreadcrumb,
    captureException: shared.captureException,
    intervalMs: shared.writerIntervalMs,
    // The existing server contract accepts 200 ops. A full acknowledged
    // batch continues after 2 s instead of waiting another ~30 s.
    limit: SYNC_V2_MAX_OPS_PER_PUSH,
    catchUpDelayMs: 2_000,
    // The HTTP endpoint allows 6 MiB; reserve headroom and split by actual
    // UTF-8 size instead of terminally rejecting an oversized whole batch.
    maxBodyBytes: 5 * 1024 * 1024,
    flushOnStart: true,
    originDeviceId: shared.originDeviceId,
    onTickComplete: (result) => {
      // Тік міг спорожнити чергу — без цього плашка «Синхронізація · N»
      // висіла до наступного 30-секундного опитування.
      emitSyncOutboxChanged();
      // Avoid one pull per full catch-up batch: push/pull share the 60/min
      // budget. An exact multiple of 200 ends with an empty tick, so retain
      // this signal until that tick (or a partial/unsettled batch) arrives.
      if (result.pushed > 0) pushedSincePull = true;
      const caughtUp =
        result.drained < SYNC_V2_MAX_OPS_PER_PUSH && !result.hasMore;
      const unsettled = fpr.onTick(result.retried + result.rejected > 0);
      if (pushedSincePull && (caughtUp || unsettled)) {
        pushedSincePull = false;
        void bootSyncEngineReader().then((reader) => {
          void reader?.pullOnce().catch(() => {
            /* reader already reported this; its next tick retries */
          });
        });
      }
    },
  });
}

/**
 * Returns `baseMs * (1 + uniform(-spread, +spread))`, clamped to a
 * positive integer. `spread=0.2` yields a value in `[baseMs*0.8,
 * baseMs*1.2]`. Used once per boot to desynchronize fleet-wide drain
 * ticks; not re-sampled across the lifetime of a runtime instance.
 */
function randomizeIntervalMs(baseMs: number, spread: number): number {
  const factor = 1 + (Math.random() * 2 - 1) * spread;
  return Math.max(1, Math.floor(baseMs * factor));
}
