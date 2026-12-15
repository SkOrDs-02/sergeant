/**
 * Текст відмови зовнішнього провайдера (LLM-шлюз, Voyage) у вигляді, який
 * можна класти в лог, Sentry чи таблицю.
 *
 * AI-DANGER: це чужий рядок (`error.message` з тіла відповіді, `e.message`
 * або саме тіло), і провайдер може процитувати в ньому шматок запиту, тобто
 * текст людини. Pino-редакція працює по іменах ключів, а не по вмісту, і
 * ключі `reason`, `err`, `error_msg` у її список не входять, тож без цієї
 * функції цитата їхала далі як є (аудит 2026-12-15, M14). Клас А і стеля
 * довжини; код і статус відмови для діагностики передаються окремими полями
 * й лишаються повними.
 */
import { maskPii } from "./pii-mask.js";

export const PROVIDER_ERROR_TEXT_MAX_LENGTH = 200;

export function safeProviderErrorText(error: unknown): string {
  return maskPii(String(error ?? "")).slice(0, PROVIDER_ERROR_TEXT_MAX_LENGTH);
}
