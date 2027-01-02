import { SyncTransientError } from "./tickErrorReport";

/**
 * Відповідь `getSession` у формі клієнта Better Auth: `data` і `error`.
 */
export interface ReaderSessionResult {
  readonly data: { readonly user?: { readonly id?: string } } | null;
  readonly error: unknown;
}

/**
 * Статуси, які віддає проксі, коли до API не достукався. Під час кожного
 * деплою Traefik ще мить шле запити на контейнер, якого вже немає.
 */
const GATEWAY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);
const GATEWAY_RETRY_DELAY_MS = 2_000;

const statusOf = (session: ReaderSessionResult): number | undefined =>
  (session.error as { status?: number } | null)?.status;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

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
 * `SERGEANT-WEB-20`: 502/503/504 повторюємо один раз, бо наступний запит іде
 * вже на новий контейнер. Другий такий збій поспіль - не деплой, а лежачий
 * API, тож він кидає звичайну помилку і в Sentry їде.
 */
export async function resolveReaderUserId(
  getSession: () => Promise<ReaderSessionResult>,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<string | null> {
  let session = await getSession();
  if (!session.data && GATEWAY_STATUSES.has(statusOf(session) ?? 0)) {
    await wait(GATEWAY_RETRY_DELAY_MS);
    session = await getSession();
  }
  const error = session.error as { status?: number; message?: string } | null;
  const status = error?.status;
  if (error && !session.data && status !== 401 && status !== 403) {
    if (status === 429) {
      throw new SyncTransientError("sync reader: session lookup rate-limited");
    }
    const cause =
      status !== undefined ? `status ${status}` : error.message || "no status";
    throw new Error(`sync reader: session lookup failed (${cause})`);
  }
  return session.data?.user?.id ?? null;
}
