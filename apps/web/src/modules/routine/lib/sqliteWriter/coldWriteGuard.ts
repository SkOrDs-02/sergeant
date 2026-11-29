/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Захист whole-blob рядків Рутини (`routine_habit_order`, `routine_prefs`) від
 * запису з холодного (неповного) стану, плюс монотонний годинник запису.
 *
 * AI-CONTEXT (ревʼю 2026-11-29, D1-D4): поки диск не прочитано, кеш містить
 * лише те, що людина встигла зробити поверх порожнього стану. Блоб порядку з
 * такого стану (`["new"]`) і блоб prefs (дефолти) затирали справжні. Надійного
 * «виправлення потім» немає (LWW з однаковим мс відкидав корекцію, корекція
 * жила лише в памʼяті, стан виводився з кінцевого значення). Тому:
 *   - опи цих двох рядків до читання диска НЕ створюються: ні SQLite, ні
 *     outbox, ні журнал (`stripColdBlobOps`);
 *   - наміри людини журналяться ПАТЧЕМ (`journalColdPatch`) окремим записом,
 *     що переживає рестарт; після накладання на диск і журналізації звичайного
 *     запису порядку з prefs патч знімається (`ackColdPatchEntries`);
 *   - патч-записи журналу НЕ копичяться: поки диск не прочитано, нова зміна
 *     зливається з попереднім записом-патчем в один (заміна), а застосований
 *     і замінений звичайним блоб-записом патч знімається фізично, навіть у
 *     `:memory:` (спільні 200 слотів журналу на всі модулі, Д4);
 *   - «патч перекрито» = ЯВНИЙ маркер `coversPatches` у блоб-записі, який
 *     записав корекцію вже з накладеним патчем, а не будь-який пізніший
 *     блоб-запис: його могла зробити інша вкладка, що патча не бачила (Д2);
 *   - кожен запис отримує clientTs, строго більший за будь-який виданий раніше
 *     (`nextMonotonicClientTs`): LWW адаптерів строго `>`, а корекція йшла з
 *     тим самим мс, що й запис, який вона мала перекрити.
 */
import type { RoutineState } from "@sergeant/routine-domain";

import { ROUTINE_STORAGE_ERROR } from "@sergeant/routine-domain";

import {
  journalDualWrite,
  pendingDualWrites,
  removeDualWriteEntry,
  type DualWriteJournalEntry,
} from "../../../../core/durability/dualWriteJournal.js";
import { takeColdExplicitPrefs } from "../sqliteReader.js";
import {
  diffColdPatch,
  emptyColdPatch,
  isColdPatchEmpty,
  mergeColdPatch,
  type ColdPatch,
} from "../sqliteColdMerge.js";
import type { RoutineDualWriteOp } from "./diff.js";

export interface RoutineJournalPayload {
  readonly ops: readonly RoutineDualWriteOp[];
  readonly clientTs: string;
  /** Лише в записах-патчах: `ops` порожні, див. `journalColdPatch`. */
  readonly coldPatch?: ColdPatch;
  /**
   * Лише в блоб-записі корекції: id записів-патчів, які цей запис уже
   * ВРАХОВУЄ (його порядок і prefs записано з накладеним патчем). Реплей
   * вважає патч перекритим лише за цим маркером (Д2).
   */
  readonly coversPatches?: readonly string[];
}

/** Опи whole-blob рядків, які з холодного стану не пишуться. */
export function stripColdBlobOps(
  ops: readonly RoutineDualWriteOp[],
): RoutineDualWriteOp[] {
  return ops.filter(
    (op) => op.kind !== "prefs-set" && op.kind !== "habit-order-set",
  );
}

let lastClientMs = 0;

/**
 * `max(now, last + 1)`: кожен виданий `clientTs` строго більший за попередній.
 * Не ламає LWW деінде: зсув уперед лише на мілісекунди в межах одного пакета
 * записів, а реплей журналу несе власний (збережений) `clientTs`.
 */
export function nextMonotonicClientTs(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  const next = Math.max(ms, lastClientMs + 1);
  lastClientMs = next;
  return next === ms ? raw : new Date(next).toISOString();
}

/**
 * Записи-патчі цієї сторінки, що чекають, поки патч ляже в звичайний запис:
 * id → власник і сам патч (для злиття наступних змін в один запис). Записи
 * ІНШОГО користувача (гість → акаунт без reload) не зливаються й не знімаються.
 */
const patchEntries = new Map<string, { userId: string; patch: ColdPatch }>();

let storageErrorReported = false;

export function __resetColdWriteGuardForTests(): void {
  lastClientMs = 0;
  patchEntries.clear();
  storageErrorReported = false;
}

/**
 * Патч не ліг у журнал поза durable-викликом (квота, приватний режим): намір
 * живе лише в памʼяті. Та сама подія й банер, що й для збою SQL, але один раз
 * на сесію, а не на кожен запис.
 */
export function reportColdPatchNotJournaled(): void {
  if (storageErrorReported) return;
  storageErrorReported = true;
  try {
    window.dispatchEvent(
      new CustomEvent(ROUTINE_STORAGE_ERROR, {
        detail: { message: "cold patch not journaled" },
      }),
    );
  } catch {
    /* без window (тести, воркер) сповіщати нікого */
  }
}

const isPatchPayload = (payload: RoutineJournalPayload): boolean =>
  payload.coldPatch !== undefined;

/** Зняти запис-патч фізично (не опи: предикат). */
export function dropColdPatchEntry(id: string): void {
  removeDualWriteEntry<RoutineJournalPayload>(id, isPatchPayload);
  patchEntries.delete(id);
}

/**
 * Записати намір `prev → next` щодо whole-blob рядків окремим записом журналу.
 * Повертає `false`, коли запис НЕ ліг у журнал (квота, приватний режим):
 * `journalDualWrite` помилку ковтає, а для холодного шляху це єдине місце, де
 * живе намір, тож «durable»-виклик не має рапортувати успіх (ризик 1).
 */
export function journalColdPatch(
  userId: string,
  prev: RoutineState,
  next: RoutineState,
  clientTs: string,
): boolean {
  const diff = diffColdPatch(prev, next);
  // Явні вибори prefs (зокрема рівні дефолту), які різниця станів не бачить.
  const coldPatch = {
    ...diff,
    prefs: { ...diff.prefs, ...takeColdExplicitPrefs() },
  };
  if (isColdPatchEmpty(coldPatch)) return true;
  // Диск не прочитано: послідовні патчі одного користувача зливаємо в ОДИН
  // запис (нова заміна попереднього), а не додаємо по запису на кожну зміну.
  const own = [...patchEntries].filter(([, e]) => e.userId === userId);
  const older = own.reduce<ColdPatch>(
    (acc, [, e]) => mergeColdPatch(acc, e.patch),
    emptyColdPatch(),
  );
  const combined = mergeColdPatch(older, coldPatch);
  const id = journalDualWrite<RoutineJournalPayload>("routine", userId, {
    ops: [],
    clientTs,
    coldPatch: combined,
  });
  const journaled = pendingDualWrites("routine", userId).some(
    (e) => e.id === id,
  );
  // Старі записи знімаємо лише коли новий ЛІГ: інакше намір лишився б ніде.
  if (!journaled) return false;
  for (const [oldId] of own) dropColdPatchEntry(oldId);
  patchEntries.set(id, { userId, patch: combined });
  return true;
}

/**
 * Патч із журналу, який ще треба накласти. `null`, коли його вже ВРАХОВАНО:
 * пізніший запис журналу несе маркер `coversPatches` з id цього патча (корекція
 * записана вже з накладеним патчем, Д2), або патч застосовано в `:memory:`
 * (`appliedInMemory`, застарілі записи). Звичайний блоб-запис без маркера (його
 * могла зробити інша вкладка, що патча не бачила) патч НЕ перекриває.
 */
export function effectiveJournalColdPatch(
  entries: readonly DualWriteJournalEntry<RoutineJournalPayload>[],
  index: number,
): ColdPatch | null {
  const entry = entries[index];
  const patch = entry ? coldPatchOf(entry.payload) : null;
  if (!entry || !patch || entry.appliedInMemory) return null;
  const covered = entries
    .slice(index + 1)
    .some((later) => later.payload.coversPatches?.includes(entry.id));
  return covered || isColdPatchEmpty(patch) ? null : patch;
}

/** Запис журналу, який відновлюється як патч (а не як опи). */
export function coldPatchOf(payload: RoutineJournalPayload): ColdPatch | null {
  return payload.coldPatch ?? null;
}

/** Запис-патч із журналу минулого запуску чекає накладання (реплей). */
export function rememberColdPatchEntry(
  id: string,
  userId: string,
  patch: ColdPatch,
): void {
  patchEntries.set(id, { userId, patch });
}

/** id патчів цього користувача, які корекція (звичайний запис) враховує. */
export function coldPatchIdsOf(userId: string): string[] {
  return [...patchEntries]
    .filter(([, e]) => e.userId === userId)
    .map(([id]) => id);
}

/** Патч ліг у звичайний журнальований запис (або нічого не змінював): зняти. */
export function ackColdPatchEntries(userId: string): void {
  for (const id of coldPatchIdsOf(userId)) dropColdPatchEntry(id);
}
