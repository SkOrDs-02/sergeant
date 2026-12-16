import {
  SYNC_PROTOCOL_QUERY_PARAM,
  SYNC_PROTOCOL_VERSION,
} from "@sergeant/shared";
import type { HttpClient } from "../httpClient";
import {
  createSyncV2SnapshotEndpoint,
  type SyncV2SnapshotOptions,
  type SyncV2SnapshotResponse,
} from "./syncV2.snapshot";

/**
 * Типи мають дзеркалити серверну response-форму один-в-один (Hard Rule
 * #3 із `AGENTS.md`). Якщо змінюєш форму на сервері — апдейт тут і у
 * відповідному `*.test.ts`. Сервер оголошений у
 * `apps/server/src/modules/sync/syncV2.ts`, табличний whitelist
 * (наразі `routine_entries`, `routine_streaks`) — у тому ж файлі.
 */

/**
 * Допустимі op-kind на per-row рівні.
 *
 * - `insert` / `update` / `delete` — LWW-протокол з PR #021.
 * - `increment` — PN-counter primitive, додано у Stage 5 PR #042a як
 *   protocol-only заділ під PR #042b (atomic
 *   `UPDATE … SET counter = counter + delta`). Серверна apply-фабрика
 *   після PR #042a відхиляє кожен `op='increment'` engine-level
 *   `reason='op_not_supported'`; whitelist per-таблиць вмикається у
 *   PR #042b.
 */
export type SyncV2OpKind = "insert" | "update" | "delete" | "increment";

/**
 * Один запис у вхідній черзі push-у. `idempotency_key` — ULID/UUID,
 * унікальний у межах `(user_id, idempotency_key)`. Реплеї з тим самим
 * ключем повертають кешований результат, не виконуючи DML повторно.
 */
// data-04: форма `row` для `nutrition_prefs` і прапорець поле-рівневого
// злиття живуть у `@sergeant/shared`, щоб сервер і клієнт читали одне джерело.
export {
  NUTRITION_PREFS_MERGE_FIELD,
  type NutritionPrefsSyncRow,
} from "@sergeant/shared";

export interface SyncV2PushOp {
  table: string;
  op: SyncV2OpKind;
  row: Record<string, unknown>;
  client_ts: string;
  idempotency_key: string;
}

/**
 * `retry` (data-18) - сервер не зміг застосувати оп через транзієнтну помилку
 * Postgres (`reason`: `deadlock_detected` | `lock_not_available` |
 * `query_canceled`) або `reason: "unknown_table"` (data-48: таблиці ще немає
 * на сервері, а клієнт новіший за нього - вікно деплою), або
 * `reason: "clock_skew"` (data-51: `client_ts` випереджає годинник сервера
 * більш ніж на 2 хв; доти це був термінальний `rejected`) і НЕ записав його в
 * журнал: той самий `idempotency_key` можна повторити. Клієнти до цього статусу трактують його як невідомий
 * (`unknown_status:retry`) і теж повторюють.
 */
export type SyncV2OpResultStatus =
  "applied" | "duplicate" | "rejected" | "retry";

export interface SyncV2OpResult {
  idempotency_key: string;
  status: SyncV2OpResultStatus;
  reason?: string;
  /**
   * Лише на `applied`: мітка, яку сервер записав у `updated_at` і журнал,
   * коли вона відрізняється від надісланого `client_ts` (data-51: годинник
   * пристрою, що поспішає, обрізається до `server_now`). Клієнт переписує на
   * неї локальну мітку рядка, інакше відкидав би пізніші чужі правки як
   * старіші за свою. Сервери до цієї зміни поля не шлють.
   */
  client_ts?: string;
}

/**
 * Серверна відповідь на `POST /api/v2/sync/push`. `last_op_id` —
 * максимальний `id` у `sync_op_log`, який торкнули цей push (включно з
 * idempotency-кешованими попадайнями).
 *
 * НЕ використовуй `last_op_id` як курсор `pull?since=` (аудит data-12):
 * між оп-ами цього push-а в журналі можуть стояти оп-и ІНШИХ пристроїв
 * користувача з меншими `id`, і курсор за `last_op_id` пропустить їх
 * назавжди. Курсор pull рухай лише за `next_cursor` / `max(op.id)` з
 * відповіді самого `pull`.
 */
export interface SyncV2PushResponse {
  accepted: number;
  last_op_id: number;
  results: SyncV2OpResult[];
  /**
   * ISO-мітка годинника сервера в момент відповіді — для заміру зсуву
   * годинника пристрою (`apps/web/src/core/syncEngine/clockSkew.ts`).
   * Опційне: сервери до 2026-09-16 його не шлють.
   */
  server_now?: string;
}

/**
 * Один запис у відповіді pull-у. `id` — BIGSERIAL → number (Hard Rule
 * #1 — coerce у серіалайзері).
 */
export interface SyncV2PullOp {
  id: number;
  table: string;
  op: SyncV2OpKind;
  row: Record<string, unknown>;
  client_ts: string;
  server_ts: string;
  origin_device_id: string | null;
}

export interface SyncV2PullResponse {
  ops: SyncV2PullOp[];
  /**
   * `null` коли більше нічого пулити; інакше - `id` останнього запису
   * сторінки. Ненульовий і для сторінки, обрізаної серверним байтовим
   * бюджетом (`ops.length < limit`, ADR-0105): «менше за limit» НЕ означає
   * кінець, зупинятись можна лише на `null`.
   */
  next_cursor: number | null;
  /**
   * `true` лише на останній сторінці (`next_cursor: null`), коли сервер
   * притримав рядки за вотермарком видимості (довга транзакція кластера).
   * Дані ще прийдуть, тож початковий pull не вважається завершеним.
   */
  held_back?: boolean;
}

/**
 * rel-27: стеля одного запиту push/pull. Без неї завислий TCP (перемикання
 * Wi-Fi/LTE, black-holed з'єднання) тримав `inflight` push-планувальника
 * хвилинами, і жодна наступна зміна не йшла на сервер до кінця сесії.
 * Таймаут дає `ApiError` (`aborted`/`network`), який рушій трактує як
 * транзієнтну помилку й повторює з backoff.
 */
export const SYNC_V2_REQUEST_TIMEOUT_MS = 30_000;

export interface SyncV2PushOptions {
  /**
   * Опціональний `X-Origin-Device-Id`-заголовок, що дозволить
   * `pull` із того ж пристрою виключати власні записи.
   */
  originDeviceId?: string;
  /** Стеля запиту в мс; дефолт {@link SYNC_V2_REQUEST_TIMEOUT_MS}. */
  timeoutMs?: number;
}

export interface SyncV2PullOptions {
  /** Серверний default — 100, max — 500. */
  limit?: number;
  originDeviceId?: string;
  /** Стеля запиту в мс; дефолт {@link SYNC_V2_REQUEST_TIMEOUT_MS}. */
  timeoutMs?: number;
}

export interface SyncV2Endpoints {
  pushV2: (
    ops: SyncV2PushOp[],
    opts?: SyncV2PushOptions,
  ) => Promise<SyncV2PushResponse>;
  pullV2: (
    since?: number,
    opts?: SyncV2PullOptions,
  ) => Promise<SyncV2PullResponse>;
  /** ADR-0105 §3.3: знімок стану після `410 sync_cursor_expired` на pull. */
  snapshotV2: (opts?: SyncV2SnapshotOptions) => Promise<SyncV2SnapshotResponse>;
}

/**
 * Створює клієнт v2 sync поверх загального HttpClient. Шляхи —
 * `/api/v2/sync/{push,pull}`; `applyApiPrefix` залишає `/api/v2/*`
 * без модифікації, бо сервер монтує v2 окремим маунтом і не очікує
 * `/api/v1/v2/...` rewrite-у.
 */
export function createSyncV2Endpoints(http: HttpClient): SyncV2Endpoints {
  return {
    pushV2: (ops, opts) =>
      http.post<SyncV2PushResponse>(
        "/api/v2/sync/push",
        { ops },
        {
          // data-48: версія протоколу відрізняє «фронт новіший за бекенд»
          // (вікно деплою, оп чекає) від справді невідомої таблиці. Query, не
          // заголовок: старий бекенд ігнорує query, а невідомий заголовок
          // завалив би CORS preflight (див. `protocolVersion.ts`).
          query: { [SYNC_PROTOCOL_QUERY_PARAM]: SYNC_PROTOCOL_VERSION },
          timeoutMs: opts?.timeoutMs ?? SYNC_V2_REQUEST_TIMEOUT_MS,
          ...(opts?.originDeviceId
            ? { headers: { "X-Origin-Device-Id": opts.originDeviceId } }
            : {}),
        },
      ),
    pullV2: (since = 0, opts) =>
      http.get<SyncV2PullResponse>("/api/v2/sync/pull", {
        query: {
          since,
          ...(opts?.limit != null ? { limit: opts.limit } : {}),
        },
        timeoutMs: opts?.timeoutMs ?? SYNC_V2_REQUEST_TIMEOUT_MS,
        ...(opts?.originDeviceId
          ? { headers: { "X-Origin-Device-Id": opts.originDeviceId } }
          : {}),
      }),
    snapshotV2: createSyncV2SnapshotEndpoint(http),
  };
}
