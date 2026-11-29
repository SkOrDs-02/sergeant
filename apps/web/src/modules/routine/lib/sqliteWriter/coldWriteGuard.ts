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
 *   - кожен запис отримує clientTs, строго більший за будь-який виданий раніше
 *     (`nextMonotonicClientTs`): LWW адаптерів строго `>`, а корекція йшла з
 *     тим самим мс, що й запис, який вона мала перекрити.
 */
import type { RoutineState } from "@sergeant/routine-domain";

import {
  ackDualWrite,
  journalDualWrite,
} from "../../../../core/durability/dualWriteJournal.js";
import { takeColdExplicitPrefs } from "../sqliteReader.js";
import {
  diffColdPatch,
  isColdPatchEmpty,
  type ColdPatch,
} from "../sqliteColdMerge.js";
import type { RoutineDualWriteOp } from "./diff.js";

export interface RoutineJournalPayload {
  readonly ops: readonly RoutineDualWriteOp[];
  readonly clientTs: string;
  /** Лише в записах-патчах: `ops` порожні, див. `journalColdPatch`. */
  readonly coldPatch?: ColdPatch;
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

/** id записів-патчів, що чекають, поки патч ляже в звичайний запис. */
let patchEntryIds: string[] = [];

export function __resetColdWriteGuardForTests(): void {
  lastClientMs = 0;
  patchEntryIds = [];
}

/** Записати намір `prev → next` щодо whole-blob рядків окремим записом журналу. */
export function journalColdPatch(
  userId: string,
  prev: RoutineState,
  next: RoutineState,
  clientTs: string,
): void {
  const diff = diffColdPatch(prev, next);
  // Явні вибори prefs (зокрема рівні дефолту), які різниця станів не бачить.
  const coldPatch = {
    ...diff,
    prefs: { ...diff.prefs, ...takeColdExplicitPrefs() },
  };
  if (isColdPatchEmpty(coldPatch)) return;
  const id = journalDualWrite<RoutineJournalPayload>("routine", userId, {
    ops: [],
    clientTs,
    coldPatch,
  });
  patchEntryIds.push(id);
}

/** Запис журналу, який відновлюється як патч (а не як опи). */
export function coldPatchOf(payload: RoutineJournalPayload): ColdPatch | null {
  return payload.coldPatch ?? null;
}

export function rememberColdPatchEntry(id: string): void {
  if (!patchEntryIds.includes(id)) patchEntryIds.push(id);
}

/** Патч ліг у звичайний журнальований запис (або нічого не змінював): зняти. */
export function ackColdPatchEntries(): void {
  const ids = patchEntryIds;
  patchEntryIds = [];
  for (const id of ids) ackDualWrite(id);
}
