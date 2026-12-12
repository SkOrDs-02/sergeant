import type { PoolClient } from "pg";

/**
 * Транзакційний advisory-лок на користувача для записів Monobank.
 *
 * AI-CONTEXT: `SELECT … FOR SHARE` на відсутньому рядку `mono_connection`
 * нічого не блокує, тож «підключення немає» не серіалізувало видалення даних
 * (`DELETE /api/mono/data`) із вебхуком і `connect`: вебхук міг записати
 * операцію й заглушку рахунку вже ПІСЛЯ видалення. Усі три шляхи беруть цей
 * лок першим кроком своєї транзакції (одразу після `BEGIN`, до будь-якого
 * запису), тож для одного користувача виконується по одному.
 *
 * Простір ключів `(hashtext('mono_user'), hashtext(userId))` окремий від
 * `sync_op_log` (`modules/sync/serverOpLog.ts`) і від advisory-лока міграцій.
 * Лок транзакційний: знімається на COMMIT/ROLLBACK сам.
 */
export async function lockMonoUser(
  client: Pick<PoolClient, "query">,
  userId: string,
): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('mono_user'), hashtext($1))",
    [userId],
  );
}
