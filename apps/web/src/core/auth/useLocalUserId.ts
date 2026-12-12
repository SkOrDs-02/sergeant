/**
 * Last validated: 2026-07-22
 * Status: Active
 *
 * Single resolver for the id every local-first storage boot reads and
 * writes under — authenticated or anonymous.
 *
 * AI-CONTEXT: the per-module SQLite boot hooks each resolved this
 * inline, and drifted into three different answers: read-boot fell back
 * to a synthetic demo id (демо-режим знято 2026-09-17), write-boot fell
 * back to `null` (which disables the dual-write context entirely), and
 * Finyk's read-boot had no fallback at all. The consequence was that an
 * anonymous visitor's
 * first habit/expense reached the warm cache but never SQLite, so it
 * vanished on reload — silently. See
 * `docs/work/specs/anonymous-local-first-persistence.md`.
 *
 * Read- and write-boot MUST resolve the same id: a write under an id
 * the read path never boots is a row nobody reads back. Route both
 * through this hook rather than re-deriving it per module.
 *
 * `loading` (and `pending_deletion`) resolves to `null` deliberately.
 * Handing out the anonymous id while the session is still in flight
 * would land an authenticated user's first writes in the anonymous SQLite partition
 * (`sergeant-anon.db`), which the migration gate (`switchSqliteUser(userId)` in
 * `AnonymousDataMigrationProvider`) then swaps away from.
 *
 * Те саме під час збою `me` на пристрої залогіненого користувача
 * (`serverUnavailable`): id невідомий, тож `null`. Щоб це не губило записи
 * мовчки (немає dual-write контексту — `sqliteWriter` робить `if (!ctx)
 * return`), оболонка в цьому стані не рендерить застосунок взагалі:
 * `RootLayout` → `AuthUnavailableScreen`. Не знімай той гейт, не підмінивши
 * тут id власника (і тоді ж перевір App Lock, який шукає PIN за `user?.id`).
 *
 * Офлайн холодний старт (`offlineIdentity` в AuthContext) саме так і зроблено:
 * `status` там `authenticated`, а `user.id` узято зі штампа власника, тож тут
 * повертається id власника і записи лягають у його партицію та outbox.
 */

import { useAnonymousDataMigrationReady } from "../durability/AnonymousDataMigrationProvider";
import { useAuth } from "./AuthContext";
import { LOCAL_ANON_USER_ID } from "./localIdentity";

export { LOCAL_ANON_USER_ID } from "./localIdentity";

/**
 * Synthetic id scoping the rows an anonymous visitor writes. Lives in
 * the `anon` SQLite partition, isolated from every real account id.
 *
 * Decision Р2(а) in the spec above: on the first authorised boot these
 * rows migrate onto the real `userId` and the `local-anon` copies are
 * dropped. **Це вже реалізовано** — `core/durability/anonymousDataMigration.ts`,
 * що його запускає `AnonymousDataMigrationProvider` на кожному
 * автентизованому буті: знімок рядків `local-anon` по
 * `CLIENT_PULL_SUPPORTED_TABLES` → застосування в партицію акаунта →
 * push у sync-outbox → і лише ПІСЛЯ підтвердження сервера видалення
 * джерела. (Докстрінг до 2026-08-10 стверджував протилежне — «NOT
 * implemented yet» — і встиг застаріти щонайменше на два тижні.)
 */
export function useLocalUserId(): string | null {
  const { user, status } = useAuth();
  const migrationReady = useAnonymousDataMigrationReady();
  if (user?.id) return migrationReady ? user.id : null;
  if (status === "loading") return null;
  // Акаунт у вікні видалення: сесія жива, але `me` профілю не віддав, тож id
  // невідомий. Анонімний id тут означав би писати дані акаунта в анонімну
  // партицію; блокер цього екрана однаково ховає застосунок.
  if (status === "pending_deletion") return null;
  return LOCAL_ANON_USER_ID;
}
