import { logger } from "../../obs/logger.js";

/**
 * Виклик інструмента, написаний текстом.
 *
 * AI-CONTEXT (скрін власника 2026-12-30): тур синтезу їде з
 * `tool_choice: none` (`chatStreamEmptyRetry.ts`). Якщо інструмент відмовив,
 * `glm-5.2` інколи хоче повторити виклик і пише його у власному форматі
 * звичайним текстом: `<tool_call>імʼя<arg_key>…</arg_value></tool_call>`.
 * Виконати його звідси нікому, а людина бачила розмітку замість відповіді.
 * Вирізаємо блок цілком; якщо крім нього тексту немає, відповідь порожня, і
 * далі діє наявна страховка порожнього синтезу.
 */
const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";

export interface ToolCallMarkupFilter {
  /** Шматок стріму → текст, який уже безпечно показати. */
  push(delta: string): string;
  /** Кінець стріму: притриманий хвіст, якщо він не став розміткою. */
  flush(): string;
  /** Чи було щось вирізано. */
  readonly stripped: boolean;
}

/** Довжина найдовшого хвоста `text`, який може бути початком `marker`. */
function partialMarkerLength(text: string, marker: string): number {
  for (let n = Math.min(text.length, marker.length - 1); n > 0; n--) {
    if (text.endsWith(marker.slice(0, n))) return n;
  }
  return 0;
}

/** Фільтр зі станом: маркер може розірватись між дельтами. */
export function createToolCallMarkupFilter(): ToolCallMarkupFilter {
  let buffer = "";
  let inside = false;
  let stripped = false;
  return {
    push(delta) {
      buffer += delta;
      let out = "";
      for (;;) {
        const marker = inside ? CLOSE : OPEN;
        const at = buffer.indexOf(marker);
        if (at === -1) {
          const keep = partialMarkerLength(buffer, marker);
          if (!inside) out += buffer.slice(0, buffer.length - keep);
          buffer = keep > 0 ? buffer.slice(-keep) : "";
          return out;
        }
        if (!inside) out += buffer.slice(0, at);
        buffer = buffer.slice(at + marker.length);
        inside = !inside;
        stripped = true;
      }
    },
    flush() {
      // Незакритий блок відкидаємо: це обірваний виклик, а не відповідь.
      const rest = inside ? "" : buffer;
      buffer = "";
      return rest;
    },
    get stripped() {
      return stripped;
    },
  };
}

/** Те саме для готового тексту (синтез без стріму). */
export function stripToolCallMarkup(text: string): {
  text: string;
  stripped: boolean;
} {
  const filter = createToolCallMarkupFilter();
  const out = filter.push(text) + filter.flush();
  return filter.stripped
    ? { text: out.trim(), stripped: true }
    : { text, stripped: false };
}

/** Слід у лозі без тексту моделі (Hard Rule #21). */
export function noteToolCallMarkup(ctx: {
  endpoint: string;
  model: string;
  mode: "stream" | "json";
}): void {
  logger.warn({ msg: "chat_tool_call_markup_stripped", ...ctx });
}
