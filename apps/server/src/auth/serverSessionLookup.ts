/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * Query для `auth.api.getSession()`, який сервер кличе САМ, поза
 * `/api/auth/*` (`/api/v1/me`, `requireSession`, повторна автентифікація).
 *
 * AI-DANGER: `disableRefresh` тут обовʼязковий. Без нього Better Auth раз на
 * добу (`session.updateAge`) подовжує рядок сесії в БД і кладе нову куку у
 * `Set-Cookie` СВОЄЇ відповіді, а ці виклики беруть із неї лише тіло. Рядок
 * свіжий, кука стара, і `/get-session` після цього куку теж не оновлює, бо
 * судить за рядком. Людину викидало рівно через `expiresIn` (7 діб) після
 * входу, хоч би вона заходила щодня (прод 2026-12-22 → 2026-12-29).
 *
 * Подовжує сесію лише `/api/auth/get-session`: там кука доїжджає до клієнта.
 * Його кличе кожен тік синку (web і native).
 */
export function serverSessionLookupQuery(opts?: {
  disableCookieCache?: boolean | undefined;
}): { disableRefresh: true; disableCookieCache?: true } {
  return {
    disableRefresh: true,
    ...(opts?.disableCookieCache ? { disableCookieCache: true } : {}),
  };
}
