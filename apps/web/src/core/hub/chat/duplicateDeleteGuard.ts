/**
 * @status Active
 *
 * Запобіжник видалення одного з однакових ручних записів Фініка.
 *
 * Канон `hub-coach` (журнал 2026-12-18): коли однакових записів кілька, чат
 * питає, а не обирає сам. Правило є в системному промпті, але модель першого
 * ходу його не тримає: на двох однакових витратах вона одразу кликала
 * `delete_transaction` у 7 з 10 спроб, а з підказкою в результаті пошуку
 * у 4 з 6. Тому такий виклик не доходить ні до діалогу згоди, ні до
 * виконавця: модель отримує відповідь «спитай людину» і пише питання.
 *
 * Питаємо один раз. Виклик проходить, коли Сержант у попередній репліці вже
 * питав або коли вона назвала саме цей запис без двійників (щойно записана
 * витрата). Видалення ВСІХ однакових записів разом теж проходить: вибору між
 * ними там немає.
 */
import { formatNumberUk } from "@sergeant/shared";
import { resolveManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";
import { getCachedFinykSqliteState } from "../../../modules/finyk/lib/sqliteReader";
import {
  finykTransactionLabel,
  normalizeFinykId,
} from "../../lib/chatActions/finykActions/entityLookup";
import {
  hasFinykTxKey,
  toIsoDay,
} from "../../lib/chatActions/finykActions/search";
import type { ToolCallEnvelope } from "./toolCallSchema";

/** Початок відповіді; за ним наступний хід бачить, що людину вже спитали. */
const ASK_PREFIX = "Спершу питання до людини";

/**
 * Питання саме про однакові записи, яке модель поставила сама, без виклику.
 * Будь-яке «?» не годиться: «Додати ще щось?» дозволу обирати не дає. Не
 * впізнали питання: людина побачить одне повторне, а не зайве видалення.
 */
const DUPLICATE_QUESTION_RE = /однаков|дубл|обид/i;

/** Репліка історії в тому обсязі, який читає запобіжник. */
export interface ChatReply {
  role: string;
  text?: string;
  toolRefs?: unknown;
}

/** id видимих ручних записів з тим самим днем, сумою, описом і напрямом. */
function identicalManualIds(id: string): string[] {
  const { manualExpenses, hiddenTransactions } = getCachedFinykSqliteState();
  const key = (tx: (typeof manualExpenses)[number]): string =>
    JSON.stringify([
      toIsoDay(tx.date),
      Math.round(Number(tx.amount) * 100),
      String(tx.description ?? "")
        .trim()
        .toLowerCase(),
      resolveManualExpenseKind(tx),
    ]);
  const target = manualExpenses.find((tx) => String(tx.id ?? "") === id);
  if (!target) return [];
  const hidden = new Set(hiddenTransactions);
  const wanted = key(target);
  return manualExpenses
    .filter((tx) => key(tx) === wanted)
    .map((tx) => String(tx.id ?? ""))
    .filter((x) => x === id || !hasFinykTxKey(hidden, x, "manual"));
}

function alreadySettled(
  id: string,
  twins: readonly string[],
  previous: ChatReply | undefined,
): boolean {
  const text = previous?.text ?? "";
  if (text.includes("?") && DUPLICATE_QUESTION_RE.test(text)) return true;
  const refs = typeof previous?.toolRefs === "string" ? previous.toolRefs : "";
  if (refs.includes(ASK_PREFIX)) return true;
  return refs.includes(id) && !twins.some((t) => refs.includes(t));
}

/**
 * Відповіді моделі на виклики, які треба спершу уточнити в людини
 * (`tool_use id → текст`). Порожньо, коли питати нема про що.
 */
export function duplicateDeleteAnswers(
  toolCalls: readonly ToolCallEnvelope[],
  /** Історія ДО нового повідомлення людини. */
  messages: readonly ChatReply[],
): Map<string, string> {
  const previous = [...messages].reverse().find((m) => m.role === "assistant");
  const answers = new Map<string, string>();
  const deletes = toolCalls
    .filter((tc) => tc.name === "delete_transaction")
    .map((tc) => ({ call: tc, id: normalizeFinykId(tc.input["tx_id"]) }));
  const deleting = new Set(deletes.map((d) => d.id));
  for (const { call, id } of deletes) {
    const group = identicalManualIds(id);
    if (group.every((x) => deleting.has(x))) continue;
    const twins = group.filter((x) => x !== id);
    if (alreadySettled(id, twins, previous)) continue;
    const ids = group.map((x) => `(id:${x})`).join(" ");
    answers.set(
      call.id,
      `${ASK_PREFIX}: однакових записів ${formatNumberUk(group.length)}, ${finykTransactionLabel(id)} ${ids}. Нічого не змінено. (для моделі: скажи, скільки однакових записів знайшлось, і спитай, видалити один чи всі. Коли людина відповість, виклич delete_transaction з id звідси)`,
    );
  }
  return answers;
}
