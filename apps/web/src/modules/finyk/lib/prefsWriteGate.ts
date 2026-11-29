/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Гейт запису `finyk_prefs` до першого pull (P1, дзеркало data-04 Їжі).
 *
 * AI-CONTEXT: на новому пристрої, після очищення сховища чи у другій вкладці
 * (`:memory:`) локальний бут завершується з ПОРОЖНЬОЮ базою ще до першого
 * pull: `storageReady` уже `true`, а правила магазинів, готівка з історією і
 * план у слотах дефолтні. Оп `finyk_prefs`, зібраний у цьому вікні, має
 * свіжий `client_ts` і несе повний знімок із порожніми полями; поле-рівневе
 * злиття на сервері це гасить для нового бекенду, але зі старим бекендом
 * (фронт їде раніше) повний знімок затер би рядок на всіх пристроях. Тому,
 * поки для залогіненого користувача немає ні завершеного першого pull, ні
 * локального рядка prefs від попереднього pull, зміни prefs не відправляємо.
 *
 * Анонімний режим (`local-anon` не синкається) не блокується.
 */
import { readActiveSqliteUserId } from "../../../core/db/sqlite";
import { hasCompletedInitialPull } from "../../../core/syncEngine/initialPullState";
import { isSyncableUserId } from "../../../core/syncEngine/syncableUserId";
import { getCachedFinykSqliteState } from "./sqliteReader";

/** `true`, коли prefs можна відправляти в хмару без ризику затерти чуже. */
export function isFinykPrefsWritable(): boolean {
  const userId = readActiveSqliteUserId();
  if (!userId || !isSyncableUserId(userId)) return true;
  if (hasCompletedInitialPull(userId)) return true;
  // Копія вже наповнена попереднім pull (є локальний рядок prefs): офлайн
  // після перезавантаження людина не мусить чекати мережі.
  const cache = getCachedFinykSqliteState();
  return cache.refreshedAt !== null && cache.merchantRules != null;
}
