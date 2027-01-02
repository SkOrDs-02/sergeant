import { SyncTransientError } from "./tickErrorReport";

/**
 * Відповідь `getSession` у формі клієнта Better Auth: `data` і `error`.
 */
export interface ReaderSessionResult {
  readonly data: { readonly user?: { readonly id?: string } } | null;
  readonly error: unknown;
}

/**
 * Користувач для pull-тіка.
 *
 * data-04: `null` тут означає «вийшов», а reader на `null` скидає прапор
 * «початковий pull завершено». Тимчасовий збій `getSession` (офлайн, 5xx)
 * теж дає `data: null`, але виходом не є: кидаємо, тож тік падає, а прапор
 * лишається. Writer тримає `shared.resolveUserId` (там `null` = порожній
 * drain).
 *
 * `SERGEANT-WEB-1M`: 429 від сервера (шторм push-ів ділить рейт-ліміт із
 * `get-session`) - очікувана пауза, тому `SyncTransientError`, і в Sentry
 * вона не їде. Решта збоїв несе статус або текст транспорту в заголовку:
 * так `classifyTickError` відсікає офлайн, а Sentry розводить 5xx і мережу
 * по різних issue.
 *
 * `SERGEANT-WEB-20`: помилка несе `status`, за ним reader відрізняє 502/503/504
 * (перезапуск API під час деплою) і повторює тік із паузами.
 */
export async function resolveReaderUserId(
  getSession: () => Promise<ReaderSessionResult>,
): Promise<string | null> {
  const session = await getSession();
  const error = session.error as { status?: number; message?: string } | null;
  const status = error?.status;
  if (error && !session.data && status !== 401 && status !== 403) {
    if (status === 429) {
      throw new SyncTransientError("sync reader: session lookup rate-limited");
    }
    const cause =
      status !== undefined ? `status ${status}` : error.message || "no status";
    throw Object.assign(
      new Error(`sync reader: session lookup failed (${cause})`),
      { status },
    );
  }
  return session.data?.user?.id ?? null;
}
