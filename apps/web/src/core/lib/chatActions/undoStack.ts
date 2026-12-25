/**
 * Стек виконаних дій чату для «скасуй останнє» (рішення власника 2026-12-04).
 *
 * AI-CONTEXT: замикання `undo` жили лише в 5-секундному тості
 * (`reportExecutedTools`), тож після його зникнення відкотити дію можна було
 * тільки руками. Тепер кожна мутуюча дія чату лягає сюди, включно з тими, що
 * відкату не мають: інакше «скасуй останнє» мовчки відкотило б ПОПЕРЕДНЮ дію,
 * а людина просила про останню.
 *
 * Межі: поточна сесія вкладки (модульний стан, перезавантаження чистить),
 * вік запису до 15 хв, глибина до 20. Тост і інструмент ділять одноразовість
 * через `entry.consumed`: відкат не спрацює двічі, з якого б боку його не
 * викликали.
 */

export const UNDO_STACK_MAX_DEPTH = 20;
export const UNDO_STACK_MAX_AGE_MS = 15 * 60 * 1000;

export interface ChatUndoEntry {
  tool: string;
  /** Людський рядок результату, без технічних id. */
  summary: string;
  /** `null` — дія відкату не має. */
  undo: (() => void) | null;
  at: number;
  /** Відкат уже виконано (тостом або інструментом). */
  consumed: boolean;
  /**
   * Запис став верхнім після ВІДМОВИ скасувати новіший. Людина далі каже
   * «скасуй» про ту саму новішу дію, тож відкат цього запису питає згоди.
   */
  needsConfirm?: boolean;
}

const stack: ChatUndoEntry[] = [];

/** Кладе запис нагору стека; найстаріші понад глибину відпадають. */
export function pushUndoEntry(
  input: Pick<ChatUndoEntry, "tool" | "summary" | "undo">,
  now: number = Date.now(),
): ChatUndoEntry {
  const entry: ChatUndoEntry = { ...input, at: now, consumed: false };
  stack.push(entry);
  while (stack.length > UNDO_STACK_MAX_DEPTH) stack.shift();
  return entry;
}

/** Верхній запис без зняття (для підсумку діалогу підтвердження). */
export function peekUndoEntry(): ChatUndoEntry | undefined {
  return stack[stack.length - 1];
}

/** Знімає верхній запис. */
export function popUndoEntry(): ChatUndoEntry | undefined {
  return stack.pop();
}

/** Після відмови: наступний запис відкочується лише за згодою людини. */
export function requireConfirmForTop(): void {
  const top = peekUndoEntry();
  if (top) top.needsConfirm = true;
}

/** Чи питати згоди перед відкатом верхнього запису попри пряме «скасуй». */
export function topUndoNeedsConfirm(now: number = Date.now()): boolean {
  const top = peekUndoEntry();
  return Boolean(
    top?.needsConfirm &&
    top.undo &&
    !top.consumed &&
    !isUndoEntryStale(top, now),
  );
}

/** Стеля віку: запис старший за 15 хв застарів. */
export function isUndoEntryStale(
  entry: ChatUndoEntry,
  now: number = Date.now(),
): boolean {
  return now - entry.at > UNDO_STACK_MAX_AGE_MS;
}

/**
 * Одноразовий відкат запису. `true` — відкат виконано зараз; `false` — запис
 * уже скасовано або відкату не має. Якщо `undo` кинув, запис лишається
 * нескасованим (повтор можливий), виняток іде далі.
 */
export function runEntryUndo(entry: ChatUndoEntry): boolean {
  if (entry.consumed || !entry.undo) return false;
  entry.undo();
  entry.consumed = true;
  return true;
}

/** Лише для тестів. */
export function clearUndoStack(): void {
  stack.length = 0;
}

/** Лише для тестів. */
export function undoStackSize(): number {
  return stack.length;
}
