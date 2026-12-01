/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Клієнт, що збирає записи одного переходу стану модуля і комітить їх
 * однією транзакцією разом із рядками `sync_op_outbox`
 * (FULL-20261129-FIZRUK-14).
 *
 * AI-CONTEXT: раніше адаптер писав рядок (`client.run`), а оп у чергу синку
 * окремим ланцюжком `enqueueOutboxUpsert`. Збій enqueue або вбита вкладка
 * між двома стейтментами лишали рядок локально без опа, і його доганяв лише
 * реплей журналу з localStorage на наступному буті. Тепер:
 *
 * - `run` не йде в базу, а стає в пакет;
 * - `all` читає базу напряму (записів пакета ще не видно: адаптер Фізрука
 *   читає лише рядки, які в цьому ж пакеті не пише, див. `adapter.ts`);
 * - `enqueueOutboxUpsert` на такому клієнті робить усі перевірки (дедуп,
 *   схема черги) на справжній базі, а сам `INSERT` ставить у пакет;
 * - `commit()` віддає пакет воркеру одним повідомленням `batch`.
 *
 * Збій будь-якої постановки в чергу «отруює» пакет: `commit()` тоді кидає і
 * не пише НІЧОГО, а журнал модуля лишається для реплею. Так рядок не ляже
 * без свого опа навіть тоді, коли викликач ковтає помилку enqueue.
 */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import type {
  SqliteBatchClient,
  SqliteBatchStatement,
} from "../db/sqliteBatch.js";
import { notifyOutboxEnqueued } from "./outboxNudge.js";

/** Останній поставлений у пакет оп черги для таблиці (для дедупу вмісту). */
export interface StagedOutboxTail {
  readonly op: string;
  readonly row: Readonly<Record<string, unknown>>;
  readonly clientTs: string;
}

export interface StagedWriteClient extends SqliteMigrationClient {
  /** Справжня база: читання, схема черги, сам коміт. */
  readonly target: SqliteBatchClient;
  /** Скільки стейтментів у пакеті зараз. */
  readonly size: number;
  stagedOutboxTail(table: string): StagedOutboxTail | undefined;
  /** Позначити рядок `table`/`id`, записаний (upsert) у цьому пакеті. */
  noteRow(table: string, id: string): void;
  /** Id рядків `table`, записаних у пакеті до цього моменту. */
  rowIds(table: string): ReadonlySet<string>;
  stageOutboxInsert(
    statement: SqliteBatchStatement,
    table: string,
    tail: StagedOutboxTail,
  ): void;
  /** Зіпсувати пакет: наступний `commit()` кине і нічого не запише. */
  poison(error: unknown): void;
  /** Записати пакет однією транзакцією. Повторний виклик кидає. */
  commit(): Promise<void>;
}

/**
 * Чи це клієнт пакета. Качина перевірка без імпорту цього модуля: її
 * дублює `enqueueOutboxUpsert.ts`, який лежить на eager-шляху.
 */
export function isStagedWriteClient(
  client: SqliteMigrationClient,
): client is StagedWriteClient {
  return (
    typeof (client as Partial<StagedWriteClient>).stageOutboxInsert ===
    "function"
  );
}

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * Позначити рядок, записаний у пакеті; на звичайному клієнті нічого не
 * робить (там читання й так бачать попередні записи).
 */
export function noteStagedRow(
  client: SqliteMigrationClient,
  table: string,
  id: string,
): void {
  if (isStagedWriteClient(client)) client.noteRow(table, id);
}

/**
 * Id рядків `table`, уже записаних (upsert) раніше в цьому пакеті.
 *
 * AI-DANGER: читання в пакеті не бачать його записів. Каскад видалення, що
 * зібрав id читанням, мусить викинути з них ці id, інакше рядок, який пакет
 * щойно переніс (вправа з тренування A в B), отримав би tombstone разом зі
 * своїми дітьми.
 */
export function stagedRowIds(
  client: SqliteMigrationClient,
  table: string,
): ReadonlySet<string> {
  return isStagedWriteClient(client) ? client.rowIds(table) : NO_IDS;
}

export function createStagedWriteClient(
  target: SqliteBatchClient,
): StagedWriteClient {
  const statements: SqliteBatchStatement[] = [];
  // Беремо `batch` зараз: здатність може зникнути посеред сесії (воркер
  // старішої версії, `sqlite.ts`), а цей пакет уже зібрано під неї. Сам
  // `batch` зʼєднання тоді шле стейтменти по одному, і запис не губиться.
  const sendBatch = target.batch.bind(target);
  const tails = new Map<string, StagedOutboxTail>();
  const written = new Map<string, Set<string>>();
  let outboxStaged = 0;
  let poisoned: unknown = null;
  let committed = false;

  const push = (statement: SqliteBatchStatement) => {
    if (committed) {
      // Пізній запис після коміту загубився б мовчки: кидаємо, щоб це
      // побачив тест, а не користувач.
      throw new Error("stagedWriteClient: write after commit");
    }
    statements.push(statement);
  };

  const client: StagedWriteClient = {
    target,
    get size() {
      return statements.length;
    },
    exec() {
      // DDL у пакеті не буває: схеми доводять мігратори на `target`.
      throw new Error("stagedWriteClient: exec is not supported");
    },
    run(sql, params) {
      push({ sql, bind: params ?? [] });
    },
    all(sql, params) {
      return target.all(sql, params);
    },
    noteRow(table, id) {
      let ids = written.get(table);
      if (!ids) written.set(table, (ids = new Set()));
      ids.add(id);
    },
    rowIds(table) {
      return written.get(table) ?? NO_IDS;
    },
    stagedOutboxTail(table) {
      return tails.get(table);
    },
    stageOutboxInsert(statement, table, tail) {
      push(statement);
      tails.set(table, tail);
      outboxStaged += 1;
    },
    poison(error) {
      poisoned ??= error ?? new Error("stagedWriteClient: poisoned");
    },
    async commit() {
      if (committed) throw new Error("stagedWriteClient: already committed");
      committed = true;
      if (poisoned !== null) throw poisoned;
      if (statements.length === 0) return;
      await sendBatch(statements);
      // Як і `enqueueOutboxUpsert`: свіжі рядки в черзі штовхають writer.
      if (outboxStaged > 0) notifyOutboxEnqueued();
    },
  };
  return client;
}
