import { env } from "../../env/env.js";

/**
 * Відмова на push для `increment`, старших за вікно журналу (ADR-0105 §2,
 * «побічна дія: втрата ідемпотентності»).
 *
 * Повтор опа ловиться за `idempotency_key`, а ключ живе в самому рядку
 * `sync_op_log`. Коли чистка видалить `applied`-рядок, повтор того самого
 * опа пройде apply вдруге. Для `insert`/`update`/`delete` це безпечно (LWW),
 * для `increment` (PN-лічильник `routine_streaks`) — ні: лічильник
 * подвоїться.
 *
 * ADR вимагав, щоб черга клієнта жила суттєво менше за 90 днів. Перевірка
 * 2026-11-19 (`packages/db-schema/src/sqlite/syncOpRetry.ts`,
 * `syncOpOutboxPurgeStale.ts`): обмеження за ВІКОМ для `pending` немає —
 * лише 10 спроб із паузами до 5 хв, а спроба буває тільки тоді, коли
 * застосунок відкритий. Оп, чию відповідь загубила мережа, може чекати
 * повтору скільки завгодно довго; `dead_letter` ще й повертається в
 * `pending` (`recoverDeadLetter`). Тож межу тримає сервер: він бачить і
 * старі клієнти.
 *
 * Чому `client_ts` достатньо. Оп приймається, лише якщо `client_ts` не
 * випереджає годинник сервера більш ніж на `CLOCK_SKEW_FORWARD_MS` (2 хв,
 * `clientClock.ts`; до data-51 була 1 год). Отже рядок, який чистка вже могла видалити
 * (`server_ts < now - D`), має `client_ts < now - D + 2 хв`. Відмова для
 * всього, що старше `now - D + 1 доба`, накриває такі оп-и з запасом,
 * незалежно від того, як годинник пристрою поводився потім.
 *
 * Ціна: справжній `increment`, що пролежав у черзі офлайн довше за вікно,
 * теж відхиляється. Лічильник серій веб не показує, а подвоєння було б
 * гіршим за пропуск одного кроку.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Запас понад вікно; має бути ≥ допуску годинника вперед у push (2 хв). */
export const STALE_INCREMENT_MARGIN_MS = DAY_MS;

/** Вікно журналу в днях з env; 0 — чистка вимкнена. */
export function appliedRetentionDays(): number {
  const v = env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS;
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 0;
}

/** `true` — оп може бути повтором, чий ключ чистка вже видалила. */
export function isIncrementPastReplayWindow(
  clientTs: Date,
  nowMs: number,
  retentionDays: number,
): boolean {
  if (retentionDays < 1) return false;
  const oldestSafe = nowMs - retentionDays * DAY_MS + STALE_INCREMENT_MARGIN_MS;
  return clientTs.getTime() < oldestSafe;
}

/**
 * Оп, чий повтор подвоїв би значення, хоч це не `op='increment'`: дельта води
 * (`nutrition_water_log` із `delta_ml`, `applyNutritionWaterLog`). Для нього
 * діє те саме вікно повтору, що й для `increment`.
 */
export function isReplayUnsafeDeltaOp(op: {
  table: string;
  op: string;
  row: Record<string, unknown>;
}): boolean {
  if (op.op === "increment") return true;
  return op.table === "nutrition_water_log" && op.row["delta_ml"] != null;
}

/**
 * Дельта води (не `increment`), старша за вікно журналу, не відхиляється як
 * `stale_increment`: рядок несе й абсолютний `volume_ml`, тож дельту знімаємо, і
 * оп іде звичайним LWW-`set` (повтор такого опа ідемпотентний). Мутує `op.row`.
 */
export function dropDeltaPastReplayWindow(
  op: { table: string; op: string; row: Record<string, unknown> },
  clientTs: Date,
): void {
  if (
    !isReplayUnsafeDeltaOp(op) ||
    !isIncrementPastReplayWindow(clientTs, Date.now(), appliedRetentionDays())
  ) {
    return;
  }
  const { delta_ml: _dropped, ...rest } = op.row;
  void _dropped;
  op.row = rest;
}
