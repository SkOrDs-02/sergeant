/**
 * Чи є повідомлення людини прямим проханням скасувати останню дію чату.
 *
 * AI-DANGER: це єдина причина, з якої `undo_last_action` (режим `destructive`
 * в `TOOL_RISK`) виконується БЕЗ діалогу підтвердження. Перевіряється рядок,
 * який надрукувала людина, а не те, що прийшло в контекст: текст з чужого
 * джерела (призначення платежу в `[Останні операції]`) змінити його не може.
 * Тому звірка сувора: дієслово скасування або самостійне, або з вказівником
 * на «останнє / це». «Скасуй підписку Netflix» під неї не підпадає.
 */

const VERB =
  "(?:скас\\p{L}*|відміни\\p{L}*|відмін\\p{L}*|відкот\\p{L}*|undo)(?!\\p{L})";
const POINTER =
  "(?:останн\\p{L}*|попередн\\p{L}*|щойно\\p{L}*|востаннє|це|цю|те|ту|все|дію|назад)(?!\\p{L})";
const FILLER =
  /^(?:ой|ох|ай|стоп|ні|ну|блін|так|не те|не так|я помилив(?:ся|ась)|помилив(?:ся|ась)|будь ласка|будь-ласка)(?![\p{L}])[\s,.!…-]*/u;
const POLITE_TAIL = "(?:[\\s,]+(?:будь[ -]?ласка|плз))?";

const BARE_VERB = new RegExp(`^${VERB}${POLITE_TAIL}[\\s.!?…]*$`, "u");
const VERB_POINTER = new RegExp(
  `^${VERB}(?:[\\s,]+\\p{L}+){0,1}?[\\s,]+${POINTER}${POLITE_TAIL}[\\s.!?…]*$`,
  "u",
);
const MISTAKE_ONLY = /(?:не те|не так|помилив(?:ся|ась))/u;

/** `true`, якщо людина прямо просить скасувати останню дію. */
export function isUndoRequest(message: string | undefined | null): boolean {
  if (!message) return false;
  let rest = message.trim().toLowerCase().replace(/ʼ|’/g, "'");
  if (rest.length === 0 || rest.length > 60) return false;
  const original = rest;
  // Вигуки й «не те» перед власне проханням.
  for (let i = 0; i < 6; i++) {
    const next = rest.replace(FILLER, "");
    if (next === rest) break;
    rest = next;
  }
  if (rest === "") return MISTAKE_ONLY.test(original);
  return BARE_VERB.test(rest) || VERB_POINTER.test(rest);
}
