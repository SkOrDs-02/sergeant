/**
 * Чисті хелпери для push-сповіщення «Серія під загрозою».
 *
 * Виокремлено з `sw.ts` (воркер не можна змонтувати у Vitest) і з тієї ж
 * причини, що `./pushPayload`: файл без залежностей, щоб і воркер, і сторінка
 * (модуль routine) ділили одні константи й один парсер тегу.
 *
 * AI-CONTEXT: сервер (`apps/server/src/lib/reminders/streakRiskSweep.ts`) шле
 * push о 20:00 з `tag` = `routine_notify_streak_risk_<день пристрою>` — цей
 * самий ключ є міткою дня в localStorage (`streakAtRiskNotifyKey` з
 * `@sergeant/routine-domain`). Про серверний push вкладка не знає, тож воркер
 * повідомляє її сам (повідомлення `ROUTINE_STREAK_RISK_SHOWN` і параметр URL
 * при кліку), а вона ставить мітку й не дублює сповіщення. Зміна префікса тут
 * без зміни домену ламає дедуп: pin-тест `streakRiskPush.test.ts`.
 */

/** Префікс tag, за яким воркер відрізняє push про серію. */
export const STREAK_RISK_TAG_PREFIX = "routine_notify_streak_risk_";

/** Тип повідомлення воркер → вкладка: «сповіщення про серію показано». */
export const ROUTINE_STREAK_RISK_SHOWN = "ROUTINE_STREAK_RISK_SHOWN";

/** Параметр URL, яким клік по сповіщенню передає день вкладці, що відкривається. */
export const STREAK_RISK_URL_PARAM = "streakRiskShown";

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` дня пристрою, якщо tag належить push-у про серію; інакше `null`. */
export function streakRiskDayFromTag(tag: unknown): string | null {
  if (typeof tag !== "string" || !tag.startsWith(STREAK_RISK_TAG_PREFIX)) {
    return null;
  }
  const day = tag.slice(STREAK_RISK_TAG_PREFIX.length);
  return DAY_KEY_RE.test(day) ? day : null;
}

/** Форма повідомлення воркер → вкладка. */
export interface StreakRiskShownMessage {
  type: typeof ROUTINE_STREAK_RISK_SHOWN;
  data: { dayKey: string };
}

export function buildStreakRiskShownMessage(
  dayKey: string,
): StreakRiskShownMessage {
  return { type: ROUTINE_STREAK_RISK_SHOWN, data: { dayKey } };
}

/** День з довільного повідомлення воркера; `null`, якщо це не наше повідомлення. */
export function parseStreakRiskShownMessage(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const { type, data } = raw as { type?: unknown; data?: unknown };
  if (type !== ROUTINE_STREAK_RISK_SHOWN) return null;
  const day = (data as { dayKey?: unknown } | null | undefined)?.dayKey;
  return typeof day === "string" && DAY_KEY_RE.test(day) ? day : null;
}

/** Додати до шляху параметр із днем (шлях уже пройшов `safeNotificationPath`). */
export function withStreakRiskParam(path: string, dayKey: string): string {
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${STREAK_RISK_URL_PARAM}=${dayKey}${hash}`;
}

/** День з параметра URL (`location.search`); `null`, якщо параметра немає чи він зіпсований. */
export function streakRiskDayFromSearch(search: string): string | null {
  const day = new URLSearchParams(search).get(STREAK_RISK_URL_PARAM);
  return day && DAY_KEY_RE.test(day) ? day : null;
}
