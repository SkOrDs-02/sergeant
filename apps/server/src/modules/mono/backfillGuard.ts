/**
 * Взаємне виключення бекфілів Monobank на користувача (in-memory, як
 * `progressByUser` у `backfill.ts`).
 *
 * Бекфіл запускають два шляхи: ручний `POST /api/mono/backfill` і фоновий
 * після `connect` (`historyFetch.ts`). Обидва ходять у виписку під тим самим
 * ліміщ Monobank (1 запит / 60 с на токен), тож паралельний запуск лише
 * з'їдає ліміт і дублює роботу. Кожен шлях бере «оренду» (`lease`) на
 * користувача; друга спроба отримує `null` і не стартує.
 *
 * Оренда ще й вимикач: `abortBackfill` (виклик із `disconnect`) позначає її
 * скасованою, а цикли бекфілу перед кожним запитом до банку перевіряють
 * `lease.aborted` і зупиняються, не ходячи далі з токеном із замикання.
 */

export interface BackfillLease {
  aborted: boolean;
}

const leases = new Map<string, BackfillLease>();

/** `null`, якщо бекфіл цього користувача вже йде. */
export function acquireBackfillLease(userId: string): BackfillLease | null {
  if (leases.has(userId)) return null;
  const lease: BackfillLease = { aborted: false };
  leases.set(userId, lease);
  return lease;
}

/** Звільняє оренду, лише якщо вона ще чинна (після `abort` місце вже вільне). */
export function releaseBackfillLease(
  userId: string,
  lease: BackfillLease,
): void {
  if (leases.get(userId) === lease) leases.delete(userId);
}

/**
 * Зупиняє бекфіл користувача (відключення банку). Місце звільняється одразу,
 * щоб повторний `connect` міг стартувати власний бекфіл, не чекаючи, поки
 * старий дійде до найближчої перевірки (пауза між запитами ~60 с).
 */
export function abortBackfill(userId: string): void {
  const lease = leases.get(userId);
  if (!lease) return;
  lease.aborted = true;
  leases.delete(userId);
}

/** Кидається циклом бекфілу, коли оренду скасовано. */
export class BackfillAbortedError extends Error {
  constructor() {
    super("backfill aborted: monobank connection removed");
    this.name = "BackfillAbortedError";
  }
}

export function throwIfAborted(lease: BackfillLease | undefined): void {
  if (lease?.aborted) throw new BackfillAbortedError();
}

/** Test-only. */
export function __resetBackfillLeases(): void {
  leases.clear();
}
