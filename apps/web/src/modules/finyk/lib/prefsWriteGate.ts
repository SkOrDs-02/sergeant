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
import {
  emptyPrefsColumns,
  columnsToLike,
  computePrefsDelta,
  type FinykPrefsDelta,
  type PrefsLike,
} from "@sergeant/finyk-domain/domain/prefsDelta";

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

/**
 * Відкладена зміна prefs: те, що людина змінила ДО першого pull. Раніше така
 * зміна мовчки губилась (тумблер «відскакував»: overlay перезаписував слот
 * значенням із кешу). Тепер тримаємо `база -> останнє нове значення` і після
 * pull накладаємо як дельту на свіжий локальний рядок (`flushDeferredFinykPrefs`
 * у `chatBridge.ts`). Лише памʼять процесу: перезавантаження до першого pull
 * відкладене губить (задокументовано в каноні).
 */
let deferred: { base: PrefsLike; latest: PrefsLike } | null = null;

/** `base` фіксується першим відкладенням; `latest` - остання думка людини. */
export function deferFinykPrefsChange(
  base: PrefsLike | null,
  latest: PrefsLike,
): void {
  deferred = {
    base: deferred?.base ?? base ?? columnsToLike(emptyPrefsColumns()),
    latest,
  };
}

/**
 * Відкладення ТОЧКОВОЇ зміни (чат-дія знає лише одне поле, наприклад план):
 * якщо вже є відкладена зміна людини, патч накладається НА неї (`latest`),
 * а не на базу з кешу, інакше він затер би попередню відкладену правку (тумблер
 * чи правило), зроблену до першого pull.
 */
export function deferFinykPrefsPatch(
  base: PrefsLike,
  patch: Partial<PrefsLike>,
): void {
  if (deferred) {
    deferred = {
      base: deferred.base,
      latest: { ...deferred.latest, ...patch },
    };
    return;
  }
  deferred = { base, latest: { ...base, ...patch } };
}

export function hasDeferredFinykPrefs(): boolean {
  return deferred !== null;
}

/** Забирає відкладену дельту (`база -> нове значення`) і очищає стан. */
export function takeDeferredFinykPrefs(): FinykPrefsDelta | null {
  if (!deferred) return null;
  const { base, latest } = deferred;
  deferred = null;
  const delta = computePrefsDelta(base, latest);
  return Object.keys(delta).length > 1 ? delta : null;
}

export function __resetDeferredFinykPrefsForTests(): void {
  deferred = null;
}
