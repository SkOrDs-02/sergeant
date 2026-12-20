import {
  ROUTINE_EVENT,
  defaultRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { DualWriteOutcome } from "@sergeant/dualwrite-core";
import { logger as webLogger } from "@shared/lib";

import { recordDualWriteOutcome } from "../../../../core/observability/dualWriteTelemetry.js";
import { refreshAfterReplay } from "./replayRefresh.js";
import {
  applyRoutineDualWriteOps,
  type ApplyDualWriteResult,
  type DualWriteLogger,
} from "./adapter.js";
import { diffRoutineDualWriteOps, type RoutineDualWriteOp } from "./diff.js";
import {
  PARITY_SAMPLE_EVERY,
  __resetRoutineParitySamplingForTests,
  runParityProbe,
  shouldSampleParity,
} from "./paritySampling.js";
import {
  __resetColdWriteGuardForTests,
  ackColdPatchEntries,
  coldPatchIdsOf,
  dropColdPatchEntry,
  effectiveJournalColdPatch,
  journalColdPatch,
  nextMonotonicClientTs,
  rememberColdPatchEntry,
  reportColdPatchNotJournaled,
  stripColdBlobOps,
  type RoutineJournalPayload,
} from "./coldWriteGuard.js";
import {
  journalDualWrite,
  pendingDualWrites,
  settleDualWriteEntry,
} from "../../../../core/durability/dualWriteJournal.js";
import { outboxCheckpoint } from "../../../../core/syncEngine/outboxCheckpoint.js";
import {
  beginRoutineLocalWrite,
  endRoutineLocalWrite,
} from "../localWriteWindow.js";
import {
  getCachedSqliteCompletions,
  isRoutineStateDiskLoaded,
  seedRoutineColdPatch,
  setRoutineColdRebaseListener,
} from "../sqliteReader.js";
import {
  isRoutineReadBootBlockingWrites,
  whenRoutineReadBootSettled,
} from "../readBootState.js";
import type { ColdPatch, ColdRebaseCorrection } from "../sqliteColdMerge.js";
import { emitHubBus } from "@shared/lib/modules/hubBus";

/**
 * Orchestrator for the routine dual-write layer.
 *
 * Stage 4 PR #024 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Glues
 * together:
 *
 *  - the **identity** resolver (`getUserId()`) — web reads from the
 *    React-Query `me` cache, mobile from session storage, both
 *    return `null` while bootstrapping;
 *  - the **SQLite** resolver (`getMigrationClient()`) — web returns
 *    the `migrationClient()` accessor on the lazy sqlite-wasm
 *    singleton, mobile wraps `expo-sqlite` via
 *    `createExpoSqliteRawClient`;
 *  - and the **adapter** (`applyRoutineDualWriteOps`) which performs
 *    the actual SQL writes.
 *
 * Stage 8 PR #056r removed `isEnabled()` from the context — the
 * legacy `feature.routine.sqlite_v2.dual_write` flag was default-on
 * with no toggle path remaining. Stage 10 / PR #070r-dualwrite
 * extended the schema and dual-write pipeline to cover all 7 new
 * tables (habits / tags / categories / prefs /
 * habitOrder / completionNotes), so SQLite is now mirrored
 * unconditionally for the full `RoutineState`.
 *
 * Why a registration shape: `routineStorage.ts` (the LS write layer)
 * sits below the auth + sqlite singletons in the dependency graph.
 * Pulling those in directly creates a cycle and forces every test
 * that touches the LS layer to mock React-Query + sqlite-wasm. The
 * registration pattern lets the boot wiring file (e.g. `main.tsx`)
 * install the dependencies once, and tests stay decoupled.
 *
 * Best-effort guarantees:
 *
 *  - The orchestrator's promise NEVER rejects — adapter or resolver
 *    errors are caught and logged via the registered logger.
 *  - When `getUserId()` or `getMigrationClient()` return null/undefined
 *    the call is a no-op (`reason: "user-id-missing"` /
 *    `"sqlite-unavailable"`) — useful for the early boot window
 *    where state isn't hydrated yet.
 */

export interface RoutineDualWriteContext {
  /** Owning user id, or `null` if not yet known. */
  getUserId(): string | null;
  /**
   * Resolves the SQLite migration client. May throw — the orchestrator
   * catches and logs. Returning `null` is treated the same as throwing.
   */
  getMigrationClient(): Promise<SqliteMigrationClient | null>;
  /** Returns the timestamp written to `created_at` / `updated_at`. */
  getNow(): string;
  /** Optional structured logger. Defaults to `webLogger.warn` wrapper. */
  logger?: DualWriteLogger;
}

let registeredContext: RoutineDualWriteContext | null = null;
/** Усі живі реєстрації в порядку появи — див. AI-DANGER нижче. */
const liveContexts: RoutineDualWriteContext[] = [];

/**
 * AI-DANGER: реєстрантів БІЛЬШЕ НІЖ ОДИН, і це навмисно — тому teardown
 * ПОВЕРТАЄ попередній контекст, а не обнуляє слот.
 *
 * Як воно ламалось (знахідка PR-R1, аудит 2026-09-13). Слот був один, а
 * teardown робив `if (registeredContext === ctx) registeredContext = null`.
 * Реєструються двоє: глобальний boot-кластер (змонтований завжди через
 * `RootLayout`) і сам модуль. Модуль реєструється пізніше й перекриває
 * кластерний контекст; на анмаунті модуля його teardown бачить СВІЙ
 * контекст у слоті й обнуляє його — а кластер більше нічого не
 * реєструє, бо його ефект залежить від `[userId]`. Далі
 * `is…DualWriteRegistered()` вертає `false`, і dual-write мовчки стає
 * no-op до кінця сесії: запис із чату доїжджає лише до localStorage.
 *
 * Чому саме стек, а не «прибрати другого реєстранта». У Фініку кластер
 * гейтиться на `user || isDemoActive()`, тож для анонімного відвідувача
 * він не рендериться взагалі — і модульна реєстрація там єдина робоча
 * (замір 2026-08-06: без неї кожна витрата аноніма жила лише в теплому
 * кеші й зникала на перезавантаженні). Тобто другий реєстрант потрібен;
 * поламаний був сам реєстр.
 *
 * `liveContexts` тримає всі живі реєстрації в порядку появи, а
 * `registeredContext` — завжди остання з них. Teardown прибирає СВІЙ
 * запис зі стека (де б він не стояв) і перераховує поточний. Порядок
 * анмаунтів тому не має значення.
 */
/**
 * Install the dual-write context. Call from the platform bootstrap
 * file (`apps/web/src/main.tsx`, mobile equivalent) when the React
 * Query client and sqlite singletons are available.
 *
 * Returns a teardown function that clears the registration — handy
 * for tests using `afterEach`.
 */
export function registerRoutineDualWriteContext(
  ctx: RoutineDualWriteContext,
): () => void {
  liveContexts.push(ctx);
  registeredContext = ctx;
  replayRoutineJournal(ctx);
  flushPendingBeforeRegistration();
  return () => {
    const at = liveContexts.lastIndexOf(ctx);
    if (at === -1) return;
    liveContexts.splice(at, 1);
    registeredContext = liveContexts[liveContexts.length - 1] ?? null;
  };
}

/** Test-only escape hatch — clears any registered context. */
export function __clearRoutineDualWriteContextForTests(): void {
  registeredContext = null;
  liveContexts.length = 0;
  replayedJournalIds.clear();
  pendingBeforeRegistration.length = 0;
  // Запуски «померлої» сторінки не мають тримати наступні (`routineDualWriteIdle`).
  inFlight = Promise.resolve();
  replayRefreshes = Promise.resolve();
  pendingReplay = null;
  __resetColdWriteGuardForTests();
}

/**
 * Returns `true` while a context is currently registered. Used by
 * the LS write layer (`routineStorage.ts`) to decide whether to read
 * the previous state at all — when no context is installed the
 * dual-write pipeline is a guaranteed no-op and the read can be
 * skipped to keep the off-flag write path unchanged.
 */
export function isRoutineDualWriteRegistered(): boolean {
  return registeredContext !== null;
}

/**
 * Run the dual-write pipeline for a `prev → next` LS-state transition.
 *
 * The function is `async` but the LS-write call site fires it
 * fire-and-forget through {@link triggerRoutineDualWrite} — callers
 * should not await it, since SQLite latency must never block a
 * `setState` round-trip.
 *
 * Every call records its terminal outcome through
 * `recordDualWriteOutcome("routine", …)` so the Stage 8 decision-gate
 * tags (`dualwrite.routine.error_rate`, `dualwrite.routine.applied`,
 * etc.) stay current on the global Sentry scope — see
 * `apps/web/src/core/observability/dualWriteTelemetry.ts`.
 */
export async function dualWriteRoutineState(
  prev: RoutineState,
  next: RoutineState,
): Promise<DualWriteOutcome> {
  const ctx = registeredContext;
  let outcome: DualWriteOutcome;
  if (ctx) {
    // Холодний запис (диск не прочитано): без опів порядку й prefs, а намір
    // людини лягає в журнал патчем (див. `./coldWriteGuard.ts`).
    const cold = !isRoutineStateDiskLoaded();
    const allOps = diffRoutineDualWriteOps(prev, next);
    const ops = cold ? stripColdBlobOps(allOps) : allOps;
    const clientTs = nextMonotonicClientTs(ctx.getNow());
    const userId = ctx.getUserId();
    // `false`: намір не ліг у журнал (квота, приватний режим), а крім журналу
    // його ніде тримати: для durable-виклику це така сама помилка запису.
    const patchJournaled =
      cold && userId ? journalColdPatch(userId, prev, next, clientTs) : true;
    outcome =
      cold && allOps.length > 0 && ops.length === 0
        ? // Усе, що змінилось, лише whole-blob: на диск нічого не йде, але це не «no-ops».
          { status: "applied", result: { applied: 0, errored: 0, skipped: 0 } }
        : await runRoutineOps(ctx, ops, clientTs, next);
    if (!patchJournaled && outcome.status === "applied") {
      outcome = {
        ...outcome,
        result: { ...outcome.result, errored: outcome.result.errored + 1 },
      };
    }
  } else {
    outcome = { status: "skipped", reason: "context-unset" };
  }
  recordDualWriteOutcome("routine", outcome);
  return outcome;
}

/**
 * `clientTs` ззовні з тієї ж причини, що й у Фініку: реплей журналу йде з
 * міткою первинного запуску. `next` null для реплею (паритет пропускаємо).
 */
async function runRoutineOps(
  ctx: RoutineDualWriteContext,
  ops: readonly RoutineDualWriteOp[],
  clientTs: string,
  next: RoutineState | null,
  deferParity?: (probe: () => Promise<void>) => void,
): Promise<DualWriteOutcome> {
  if (ops.length === 0) return { status: "skipped", reason: "no-ops" };

  // Опи не торкаються диска, доки read-boot його не прочитав: запис, складений
  // поверх порожнього кеша, інакше затирав порядок і prefs наявних звичок
  // раніше, ніж boot їх побачив. Журнал уже тримає запис (він переживе
  // перезавантаження), а `readBootState` має стелю, тож вічно це не чекає.
  // Без boot у польоті не додаємо жодного await: порядок мікротасків шляху
  // запису лишається таким, яким його знають наявні гейти.
  if (isRoutineReadBootBlockingWrites()) await whenRoutineReadBootSettled();

  const userId = ctx.getUserId();
  if (!userId) {
    logSafe(ctx, "warn", "dual-write skipped: user id unavailable", {
      ops: ops.length,
    });
    return { status: "skipped", reason: "user-id-missing" };
  }

  let client: SqliteMigrationClient | null = null;
  try {
    client = await ctx.getMigrationClient();
  } catch (err) {
    logSafe(ctx, "warn", "dual-write skipped: sqlite unavailable", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { status: "skipped", reason: "sqlite-unavailable" };
  }
  if (!client) {
    logSafe(ctx, "warn", "dual-write skipped: sqlite returned null", {});
    return { status: "skipped", reason: "sqlite-unavailable" };
  }

  const result = await applyRoutineDualWriteOps(client, ops, {
    userId,
    clientTs,
    logger: ctx.logger,
  });
  if (!next) return { status: "applied", result };

  // Stage 8 parity probe — best-effort (`./paritySampling.ts`): семплінг, лише
  // після читання диска, звірка з актуальним станом кешу. Збій читання
  // позначається окремо (`recordReadFallback`), а не як mismatch.
  if (shouldSampleParity()) {
    const probe = () => runParityProbe(client, userId);
    if (deferParity) deferParity(probe);
    else await probe();
  }

  return { status: "applied", result };
}

// Перше читання диска після холодного запису (або патчу з журналу): reader
// віддає пару, диф якої дає ЛИШЕ порядок і prefs, уже з накладеним патчем
// людини. Це один звичайний журнальований запис зі свіжим clientTs, а не
// «виправлення» раніше записаного: з холодного стану ці рядки не писались.
setRoutineColdRebaseListener(({ prev, next }: ColdRebaseCorrection) => {
  const completions = getCachedSqliteCompletions().completions;
  const toState = (fields: ColdRebaseCorrection["prev"]): RoutineState => ({
    ...defaultRoutineState(),
    ...fields,
    completions,
  });
  triggerRoutineDualWrite(toState(prev), toState(next), {
    ordered: true,
    cold: false,
    ackPatch: true,
  });
});

// Розписка про всі запущені записи. Навмисно `allSettled`, а не
// послідовна черга як у finyk/nutrition: тут завдання стартує одразу,
// планування не змінюється — змінна лише дає чим дочекатись їх усіх.
let inFlight: Promise<unknown> = Promise.resolve();
/**
 * Перечитування кеша після реплею НЕ входить в `inFlight`: воно чекає тиші
 * записів (`whenRoutineLocalWritesIdle`), а `ordered`-запуск чекає `inFlight`.
 * Якби refresh сидів у ньому, корекція порядку чекала б refresh, а refresh її
 * запис: взаємне очікування до стелі. `routineDualWriteIdle` дочекається обох.
 */
let replayRefreshes: Promise<unknown> = Promise.resolve();
let pendingReplay: Promise<unknown> | null = null;

/** Поки журнал відновлює звички, перше читання може ще не бачити їх. */
export function pendingRoutineReplay() {
  return pendingReplay;
}

/**
 * Resolves once every dual-write started so far has settled.
 *
 * `triggerRoutineDualWrite` is fire-and-forget, so a caller that
 * reloads the page right after it loses the write — which is exactly
 * what the Hub-backup import did (`core/hub/hubBackup.ts` →
 * `window.location.reload()`).
 */
export async function routineDualWriteIdle(): Promise<void> {
  let awaited: Promise<unknown> | null = null;
  let awaitedRefreshes: Promise<unknown> | null = null;
  while (awaited !== inFlight || awaitedRefreshes !== replayRefreshes) {
    awaited = inFlight;
    awaitedRefreshes = replayRefreshes;
    await Promise.all([awaited, awaitedRefreshes]);
  }
}

/**
 * Fire-and-forget entry point used by `routineStorage.ts` /
 * `routineStore.ts`. Resolves immediately so the LS-write call site
 * doesn't pay any latency on the happy path.
 */
/** Записи, що прийшли до реєстрації контексту — див. AI-DANGER у {@link triggerRoutineDualWrite}. */
let pendingBeforeRegistration: {
  prev: RoutineState;
  next: RoutineState;
  ordered: boolean;
  /** Холодність фіксується В МОМЕНТ запису: на флаші диск уже може бути прочитано. */
  cold: boolean;
  ackPatch: boolean;
}[] = [];

/** Скільки записів пішло в буфер до реєстрації контексту. Монотонний. */
let bufferedRuns = 0;

export function routineDualWriteBufferedRuns(): number {
  return bufferedRuns;
}

function flushPendingBeforeRegistration(): void {
  if (pendingBeforeRegistration.length === 0) return;
  const queued = pendingBeforeRegistration;
  pendingBeforeRegistration = [];
  for (const { prev, next, ordered, cold, ackPatch } of queued) {
    triggerRoutineDualWrite(prev, next, { ordered, cold, ackPatch });
  }
}

/**
 * `ordered` — запуск застосовує опи ПІСЛЯ всіх запусків, що вже в польоті.
 * Звичайні записи конкурують між собою (див. `inFlight`), а корекція
 * whole-blob рядків після злиття холодного запису мусить лягти останньою:
 * інакше її `routine_habit_order` міг би випередити старий запис `["new"]`.
 */
export function triggerRoutineDualWrite(
  prev: RoutineState,
  next: RoutineState,
  opts?: { ordered?: boolean; cold?: boolean; ackPatch?: boolean },
): void {
  const ordered = opts?.ordered === true;
  const cold = opts?.cold ?? !isRoutineStateDiskLoaded();
  const ackPatch = opts?.ackPatch === true;
  const ctx = registeredContext;
  if (!ctx) {
    // AI-DANGER: контекст реєструється лише після auth-резолву і лінивого
    // чанка boot-кластера (для гостя на проді ~8 с), і звичка, створена в
    // цьому вікні, раніше мовчки зникала: ні SQLite, ні журналу (прогін
    // 2026-11-20, `FULL-20261120-DATA-2`). Буферуємо в памʼяті й наздоганяємо
    // звичайним журнальованим шляхом, щойно контекст зʼявиться в межах ЦІЄЇ
    // сторінки (так само в Їжі). Перезавантаження ДО реєстрації буфер не
    // переживе: userId ще невідомий, журналювати нема під чим.
    pendingBeforeRegistration.push({ prev, next, ordered, cold, ackPatch });
    bufferedRuns += 1;
    return;
  }
  // Diff, мітку часу і журнал беремо синхронно, до мікротаски
  // (`core/durability/dualWriteJournal.ts`); холодний запис без whole-blob опів.
  const allOps = diffRoutineDualWriteOps(prev, next);
  const ops = cold ? stripColdBlobOps(allOps) : allOps;
  // Строго зростаючий clientTs: LWW адаптерів строго `>`.
  const clientTs = nextMonotonicClientTs(ctx.getNow());
  const userId = ctx.getUserId();
  // Патч не ліг у журнал: намір живе лише в памʼяті, тож той самий банер, що
  // й для збою SQL (раз на сесію).
  if (cold && userId && !journalColdPatch(userId, prev, next, clientTs)) {
    reportColdPatchNotJournaled();
  }
  // Корекція після накладання патча несе маркер: які патчі вона вже враховує.
  const covers = ackPatch && userId ? coldPatchIdsOf(userId) : [];
  const journalId =
    ops.length > 0 && userId
      ? journalDualWrite<RoutineJournalPayload>("routine", userId, {
          ops,
          clientTs,
          ...(covers.length > 0 ? { coversPatches: covers } : {}),
        })
      : null;
  // Патч людини ліг у звичайний журнальований запис (або нічого не змінює).
  if (ackPatch && userId && (ops.length === 0 || journalId !== null)) {
    ackColdPatchEntries(userId);
  }
  startRoutineRun(ctx, ops, clientTs, next, journalId, ordered);
}

/** Реплей відбувається раз на запис, хоч реєстрантів контексту кілька. */
const replayedJournalIds = new Set<string>();

function replayRoutineJournal(ctx: RoutineDualWriteContext): void {
  const userId = ctx.getUserId();
  if (!userId) return;
  const patches: ColdPatch[] = [];
  const entries = pendingDualWrites<RoutineJournalPayload>("routine", userId);
  entries.forEach((entry, index) => {
    if (replayedJournalIds.has(entry.id)) return;
    replayedJournalIds.add(entry.id);
    // Запис-патч: намір людини щодо порядку й prefs з минулого запуску.
    if (entry.payload.coldPatch) {
      // Патч, який уже враховано (маркер `coversPatches` у пізнішому записі),
      // і застосований у `:memory:` не відтворюються: блоб несе кінцевий стан.
      const patch = effectiveJournalColdPatch(entries, index);
      if (!patch) {
        dropColdPatchEntry(entry.id); // перекрито/застосовано: фізично, і в `:memory:`
        return;
      }
      rememberColdPatchEntry(entry.id, userId, patch);
      // Диск ще не прочитано: засіваємо СИНХРОННО, до реплей-ранів, і ПІД
      // живий патч (N3): живий намір цієї сесії перекриває журнальний. Інакше
      // старий намір, засіяний після читання, відкочував би новіший вибір.
      if (!isRoutineStateDiskLoaded()) seedRoutineColdPatch(patch);
      else patches.push(patch);
      return;
    }
    startRoutineRun(
      ctx,
      entry.payload.ops,
      entry.payload.clientTs,
      null,
      entry.id,
    );
  });
  if (patches.length === 0) return;
  // Диск уже прочитано: патч накладається ПІСЛЯ реплею опів (звички вже в
  // кеші, порядок не посилається на ще не прочитані), без ключів, які людина
  // змінила після читання (`seedRoutineColdPatch`).
  void inFlight.then(() => {
    let changed = false;
    for (const patch of patches) {
      changed = seedRoutineColdPatch(patch) || changed;
    }
    if (!changed) return;
    try {
      window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
    } catch {
      /* без window (тести, воркер) сповіщати нікого */
    }
    emitHubBus("storageUpdated", undefined);
  });
}

function startRoutineRun(
  ctx: RoutineDualWriteContext,
  ops: readonly RoutineDualWriteOp[],
  clientTs: string,
  next: RoutineState | null,
  journalId: string | null,
  ordered = false,
): void {
  // Бар'єр беремо синхронно, до того як `inFlight` вкаже на цей запуск.
  const barrier: Promise<unknown> = ordered ? inFlight : Promise.resolve();
  // Вікно відкривається СИНХРОННО, ще до мікротаски: оновлення кеша, яке
  // стартує в цьому ж тіку, має вже бачити запис у польоті. Розбір —
  // `../localWriteWindow.ts`.
  beginRoutineLocalWrite();
  let outcome: DualWriteOutcome | null = null;
  let parityProbe: (() => Promise<void>) | null = null;
  // Schedule on a microtask so a synchronous LS-side caller gets
  // control back before any async work begins.
  const task = barrier
    .then(async () => {
      const outboxSettled = outboxCheckpoint();
      outcome = await runRoutineOps(ctx, ops, clientTs, next, (probe) => {
        parityProbe = probe;
      });
      recordDualWriteOutcome("routine", outcome);
      // «sqlite недоступна» лишає запис у журналі для наступного буту.
      // Рядок outbox, що ще не ліг, теж лишає запис (див. outboxCheckpoint).
      // Чекаємо поза чергою: завислий outbox не має гальмувати наступні записи.
      settleDualWriteEntry("routine", journalId, outcome, outboxSettled);
    })
    .catch((err) => {
      logSafe(ctx, "warn", "dual-write task failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    })
    // `.finally` ПІСЛЯ `.catch`: вікно має закритись і на успіху, і на
    // відмові. Якби `.catch` стояв нижче, відмова закривала б вікно, не
    // дійшовши до логу.
    .finally(() => {
      endRoutineLocalWrite();
    })
    .then(async () => {
      // Паритет читає всі таблиці: після закриття вікна, а не всередині нього.
      const probe = parityProbe as (() => Promise<void>) | null;
      if (probe) await probe();
    });
  inFlight = Promise.allSettled([inFlight, task]);
  // Реплей (`next === null`) — після закриття вікна, інакше гвард теплого кеша
  // відкинув би це читання як причинно застаріле; і поза `inFlight`.
  const refresh = task.then(() =>
    next === null && wroteRows(outcome) ? refreshAfterReplay(ctx) : undefined,
  );
  replayRefreshes = Promise.allSettled([replayRefreshes, refresh]);
  if (next === null) {
    const current = replayRefreshes;
    pendingReplay = current;
    void current.then(() => {
      if (pendingReplay === current) pendingReplay = null;
    });
  }
}

function wroteRows(outcome: DualWriteOutcome | null): boolean {
  return outcome?.status === "applied" && outcome.result.applied > 0;
}

function logSafe(
  ctx: RoutineDualWriteContext,
  level: "warn" | "info",
  msg: string,
  meta: Record<string, unknown>,
): void {
  try {
    if (ctx.logger) ctx.logger(level, msg, meta);
    else if (level === "warn")
      webLogger.warn(`[routine.dualWrite] ${msg}`, meta);
  } catch {
    /* noop — logging must never throw */
  }
}

// Re-exports for callers that need the lower-level pieces (mostly tests).
export {
  PARITY_SAMPLE_EVERY,
  __resetRoutineParitySamplingForTests,
  applyRoutineDualWriteOps,
  diffRoutineDualWriteOps,
  type ApplyDualWriteResult,
  type DualWriteLogger,
  type DualWriteOutcome,
};
