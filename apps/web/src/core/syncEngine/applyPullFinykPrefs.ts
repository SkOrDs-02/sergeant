/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Pull `finyk_prefs` (P1, злиття по полях).
 *
 * AI-CONTEXT: схема збіжності. Видимий стан клієнта = ЗБЕРЕЖЕНИЙ серверний
 * злитий знімок (`base`) + ще не відправлені локальні дельти з
 * `sync_op_outbox` (у порядку черги). Сервер повертає КОЖЕН запис
 * `finyk_prefs` (і автору теж), а в рядку з маркером `prefs_merged` лежить
 * повний злитий знімок станом на цей запис журналу. Тому на pull клієнт НЕ
 * накладає чужу дельту, а замінює `base` цим знімком і перераховує видимий
 * стан. Годинники клієнтів у порівнянні не беруть участі: порядок задає id
 * запису журналу.
 *
 * `base` лежить ДОВГОВІЧНО (`kv_store`, ключ `finyk_prefs_base:<userId>`) разом
 * з id запису журналу (`seq`): перезавантаження не губить його. Власний рядок
 * із маркером = доказ, що сервер оп прийняв, тож відповідний рядок черги
 * (за `idempotency_key`) прибирається ОДРАЗУ - це переживає перезавантаження
 * і робить пам'ять процесу зайвою (раніше `acceptedKeys` губився, і оп
 * накладався повторно поверх нового знімка). Відхилений сервером оп (reject,
 * dead-letter) виходить з `pending`, і `rebuildFinykPrefsView` перераховує стан
 * від знімка (його викликає singleton через `finykPrefsRebuild.ts` після тіка з
 * reject/retry і на старті).
 *
 * Ack: видимий стан уже містить прийнятий оп, а власний рядок знімка
 * з'явиться на найближчому pull. Після цього pull singleton ще раз
 * перераховує видимий стан від злитого знімка (`requireMerged`): так видимий
 * стан не лишається застарілим, коли власного рядка в pull не було (вікно
 * деплою). Без злитого знімка (немає або сирий) прийняті оп-и складаються в
 * локальну базу (`foldAckedFinykPrefsOps`), і reject/dead-letter перераховує
 * стан від неї, а не лишає відхилений оп у видимому стані.
 *
 * Рядок БЕЗ маркера (старий сервер замінює рядок повними колонками клієнта і
 * кладе їх у журнал сирими): у порядку журналу це такий самий знімок, тож він
 * теж стає `base`. Власний сирий рядок - єдиний слід опа, прийнятого старим
 * сервером (власних рядків той не повертає, їх віддає новий, коли
 * повертається в строй). Записи, старші за збережений знімок за порядком
 * журналу (`id < seq`), ігноруються: не регресуємо до старішого стану. Відомий
 * залишок: поки старий сервер не віддав власний сирий рядок, чужий запис, що
 * в журналі СТАРШИЙ за наш оп, але дійшов пізніше, тимчасово відкотить
 * видимий стан (проміжний стан, не втрата: сервер оп має).
 *
 * AI-DANGER: цей файл вантажиться ДИНАМІЧНО з `applyPullOp.ts` (лише для
 * `finyk_prefs`). Статичний імпорт повертає формат дельти в eager-бандл
 * (бюджет 262 kB). Імпортуй лише легкий `@sergeant/finyk-domain/domain/prefsDelta`.
 */
import type { SyncV2PullOp } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  applyPrefsDeltaToColumns,
  columnsFromRow,
  emptyPrefsColumns,
  FINYK_PREFS_DELTA_FIELD,
  FINYK_PREFS_MERGED_FIELD,
  parsePrefsDelta,
  resolvePulledPrefs,
  type PendingPrefsOp,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import type { ApplyPullOutcome } from "./applyPullOp.js";

/** Збережений серверний знімок. */
interface StoredBase {
  v: 1;
  /** id запису журналу, з якого взято знімок. */
  seq: number;
  cols: PrefsColumns;
  /**
   * Знімок узято зі СИРОГО рядка (без маркера): зараз відповідає старий сервер.
   * Він не повертає власних рядків, тож після ack прийнятий оп може лишитись у
   * видимому стані, хоча чужий запис, що в журналі новіший, уже його затер.
   */
  raw?: boolean;
}

function baseKey(userId: string): string {
  return `finyk_prefs_base:${userId}`;
}

const kvReady = new WeakSet<SqliteMigrationClient>();

/** Те саме DDL, що й міграція `001_kv_store.sql`: порядок міграцій не важливий. */
async function ensureKv(client: SqliteMigrationClient): Promise<void> {
  if (kvReady.has(client)) return;
  await client.run(
    `CREATE TABLE IF NOT EXISTS kv_store (
       key        TEXT PRIMARY KEY,
       value      TEXT NOT NULL,
       updated_at INTEGER NOT NULL DEFAULT (CAST((unixepoch() * 1000) AS INTEGER))
     )`,
    [],
  );
  kvReady.add(client);
}

export async function readFinykPrefsBase(
  client: SqliteMigrationClient,
  userId: string,
): Promise<StoredBase | null> {
  try {
    const rows = await client.all<{ value: string }>(
      `SELECT value FROM kv_store WHERE key = ?`,
      [baseKey(userId)],
    );
    const raw = rows[0]?.value;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBase>;
    if (
      parsed?.v !== 1 ||
      typeof parsed.seq !== "number" ||
      !parsed.cols ||
      typeof parsed.cols.prefsJson !== "string"
    )
      return null;
    return parsed as StoredBase;
  } catch {
    return null;
  }
}

async function writeBase(
  client: SqliteMigrationClient,
  userId: string,
  base: StoredBase,
): Promise<void> {
  await ensureKv(client);
  await client.run(
    `INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value, updated_at = excluded.updated_at`,
    [baseKey(userId), JSON.stringify(base), Date.now()],
  );
}

/** Test-only. Раніше скидав пам'ять процесу; тепер стан довговічний. */
export function __resetAcceptedPrefsKeysForTests(): void {
  chain = Promise.resolve();
}

/** Серіалізація pull-запису й перерахунку: обидва пишуть видимий рядок. */
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/** Ще не відправлені оп-и `finyk_prefs` цього користувача, у порядку черги. */
export async function readPendingPrefsOps(
  client: SqliteMigrationClient,
  userId: string,
): Promise<PendingPrefsOp[]> {
  let rows: { idempotency_key: string; row: string }[];
  try {
    rows = await client.all<{ idempotency_key: string; row: string }>(
      `SELECT idempotency_key, row FROM sync_op_outbox
        WHERE user_id = ? AND table_name = 'finyk_prefs' AND status = 'pending'
        ORDER BY id ASC`,
      [userId],
    );
  } catch {
    // Таблиці черги ще немає (свіжа партиція): нічого не відправлено.
    return [];
  }
  const out: PendingPrefsOp[] = [];
  for (const r of rows) {
    try {
      const parsed: unknown = JSON.parse(r.row);
      if (parsed !== null && typeof parsed === "object")
        out.push({
          key: r.idempotency_key,
          row: parsed as Record<string, unknown>,
        });
    } catch {
      /* зіпсований рядок черги не накладається */
    }
  }
  return out;
}

async function removeOutboxKey(
  client: SqliteMigrationClient,
  userId: string,
  key: string,
): Promise<void> {
  try {
    await client.run(
      `DELETE FROM sync_op_outbox
        WHERE idempotency_key = ? AND user_id = ? AND table_name = 'finyk_prefs'`,
      [key, userId],
    );
  } catch {
    /* таблиці черги ще немає */
  }
}

/**
 * Записати видимий стан = `base` + pending. Якщо за час запису з'явився новий
 * локальний оп (правка під час pull), перераховуємо ще раз: інакше запис
 * затер би його ефект у видимому стані.
 */
async function writeVisible(
  client: SqliteMigrationClient,
  userId: string,
  base: PrefsColumns,
  updatedAt: string,
  withPending = true,
): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const pending = withPending
      ? await readPendingPrefsOps(client, userId)
      : [];
    const next = resolvePulledPrefs(base, pending);
    await client.run(
      `INSERT INTO finyk_prefs
         (user_id, monthly_plan_json, show_balance, excluded_stat_tx_ids_json,
          dismissed_recurring_json, prefs_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         monthly_plan_json = excluded.monthly_plan_json,
         show_balance = excluded.show_balance,
         excluded_stat_tx_ids_json = excluded.excluded_stat_tx_ids_json,
         dismissed_recurring_json = excluded.dismissed_recurring_json,
         prefs_json = excluded.prefs_json,
         updated_at = CASE
           WHEN julianday(finyk_prefs.updated_at) IS NULL
             OR julianday(finyk_prefs.updated_at) < julianday(excluded.updated_at)
           THEN excluded.updated_at
           ELSE finyk_prefs.updated_at
         END`,
      [
        userId,
        next.monthlyPlanJson,
        next.showBalance ? 1 : 0,
        JSON.stringify(next.excluded),
        JSON.stringify(next.dismissed),
        next.prefsJson,
        updatedAt,
        updatedAt,
      ],
    );
    if (!withPending) return;
    const after = await readPendingPrefsOps(client, userId);
    if (
      after.length === pending.length &&
      after.every((p, i) => p.key === pending[i]?.key)
    )
      return;
  }
}

export function applyFinykPrefsDeltaPull(
  client: SqliteMigrationClient,
  op: SyncV2PullOp,
  userId: string,
): Promise<ApplyPullOutcome | null> {
  return exclusive(() => applyPull(client, op, userId));
}

async function applyPull(
  client: SqliteMigrationClient,
  op: SyncV2PullOp,
  userId: string,
): Promise<ApplyPullOutcome | null> {
  if (op.op === "delete") return null;
  if (op.row["user_id"] !== userId) return "rejected";
  const marker = op.row[FINYK_PREFS_MERGED_FIELD];
  const stored = await readFinykPrefsBase(client, userId);
  const merged = typeof marker === "string" && marker !== "";

  // Власний рядок із маркером = сервер оп прийняв: з черги геть.
  if (merged) await removeOutboxKey(client, userId, marker);

  // Повторна доставка старішого запису не відкочує знімок.
  if (stored && op.id < stored.seq) return "skipped";

  // Рядок без маркера - запис старого сервера: той замінює рядок цілком
  // (повні колонки клієнта), а порядок застосування задає `client_ts` (LWW по
  // рядку). Власні оп-и старий сервер не повертає, тож видимий стан тут веде
  // той самий LWW, що й раніше (генеричний upsert після `null`): сирий рядок
  // застосовується, лише якщо новіший за локальний, і pending-дельти поверх
  // нього НЕ накладаються (старий сервер їх теж не бачив). Рівний `client_ts`
  // теж застосовується: це зазвичай власний рядок, який старий сервер повернув
  // після повернення нового (сам він власних рядків не віддавав). Знімок для
  // перерахунків (reject) вирівнюємо за цим рядком.
  if (!merged) {
    try {
      const rows = await client.all<{ newer: number | null }>(
        `SELECT (julianday(?) >= julianday(updated_at)) AS newer
           FROM finyk_prefs WHERE user_id = ?`,
        [op.client_ts, userId],
      );
      if (rows.length > 0 && !rows[0]?.newer) return "skipped";
    } catch {
      /* таблиці ще нема: застосовуємо */
    }
    const rawCols = mergeRawRow(stored?.cols ?? null, op.row);
    await writeBase(client, userId, {
      v: 1,
      seq: op.id,
      cols: rawCols,
      raw: true,
    });
    await writeVisible(client, userId, rawCols, op.client_ts, false);
    return "applied";
  }

  const base: StoredBase = { v: 1, seq: op.id, cols: columnsFromRow(op.row) };
  await writeBase(client, userId, base);
  await writeVisible(client, userId, base.cols, op.client_ts);
  return "applied";
}

/** Знімок зі сирого рядка старого сервера; відсутні колонки беруться з `prev`. */
function mergeRawRow(
  prev: PrefsColumns | null,
  row: Record<string, unknown>,
): PrefsColumns {
  const fresh = columnsFromRow(row);
  if (!prev) return fresh;
  const has = (...keys: string[]): boolean =>
    keys.some((k) => row[k] !== undefined && row[k] !== null);
  return {
    prefsJson: has("prefs_json") ? fresh.prefsJson : prev.prefsJson,
    monthlyPlanJson: has("monthly_plan_json")
      ? fresh.monthlyPlanJson
      : prev.monthlyPlanJson,
    showBalance: has("show_balance") ? fresh.showBalance : prev.showBalance,
    excluded: has("excluded_stat_tx_ids_json", "excluded_stat_tx_ids")
      ? fresh.excluded
      : prev.excluded,
    dismissed: has("dismissed_recurring_json", "dismissed_recurring")
      ? fresh.dismissed
      : prev.dismissed,
  };
}

/**
 * Прийнятий сервером (ack) власний оп накопичується в локальній базі, коли
 * серверного злитого знімка немає (`null`) або він сирий (старий сервер не
 * повертає власних рядків). Інакше `rebuildFinykPrefsView` не мав би від чого
 * перераховувати: прийняті оп-и вже вийшли з черги, а знімка, що їх містить,
 * немає. Для злитого знімка нічого не робимо: його замінить власний рядок
 * журналу (повторне накладання дельти поверх нього повернуло б те, що сервер
 * відсік за LWW).
 */
export function foldAckedFinykPrefsOps(
  client: SqliteMigrationClient,
  userId: string,
  rows: readonly Record<string, unknown>[],
): Promise<void> {
  return exclusive(async () => {
    const stored = await readFinykPrefsBase(client, userId);
    if (stored && !stored.raw) return;
    let cols = stored?.cols ?? emptyPrefsColumns();
    let changed = false;
    for (const row of rows) {
      const delta = parsePrefsDelta(row[FINYK_PREFS_DELTA_FIELD]);
      if (!delta) continue;
      cols = applyPrefsDeltaToColumns(cols, delta);
      changed = true;
    }
    if (!changed) return;
    await writeBase(client, userId, {
      v: 1,
      seq: stored?.seq ?? 0,
      cols,
      raw: true,
    });
  });
}

/** Чи є в цього користувача видимий рядок `finyk_prefs`. */
async function hasVisibleRow(
  client: SqliteMigrationClient,
  userId: string,
): Promise<boolean> {
  try {
    const rows = await client.all<{ x: number }>(
      `SELECT 1 AS x FROM finyk_prefs WHERE user_id = ? LIMIT 1`,
      [userId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Перерахувати видимий стан від бази + pending-дельт. Викликається після
 * reject/dead-letter, після ack і на старті: оп, що вийшов із `pending`,
 * перестає впливати на видимий стан. База - збережений знімок (злитий або
 * сирий, у який `foldAckedFinykPrefsOps` складає прийняті оп-и); без знімка
 * база порожня, але лише коли видимий рядок уже є (перерахунок не створює
 * рядка, який пускає запис prefs повз `prefsWriteGate`).
 *
 * `requireMerged` - лише для злитого знімка (шлях після ack). `false` -
 * нічого не змінено.
 */
export function rebuildFinykPrefsView(
  client: SqliteMigrationClient,
  userId: string,
  options: { requireMerged?: boolean } = {},
): Promise<boolean> {
  return exclusive(async () => {
    const stored = await readFinykPrefsBase(client, userId);
    if (options.requireMerged && (!stored || stored.raw)) return false;
    if (!stored && !(await hasVisibleRow(client, userId))) return false;
    const base = stored?.cols ?? emptyPrefsColumns();
    // Епоха як `updated_at`: CASE у upsert лишає наявне, свіжіше значення.
    await writeVisible(client, userId, base, "1970-01-01T00:00:00.000Z");
    return true;
  });
}
