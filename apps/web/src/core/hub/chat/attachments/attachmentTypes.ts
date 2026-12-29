/**
 * Status: Active
 *
 * Поля вкладень на повідомленні чату. Живуть у тому самому зашифрованому
 * слоті історії, що й решта чату (`hubChatSessions.ts`, `aiAtRest.ts`); на
 * сервері нічого не зберігається.
 */
import type { AttachmentCardRecord } from "@sergeant/shared";

/**
 * Стан картки-чернетки. `saved` і `dismissed` переживають перезавантаження,
 * тож записана картка не пропонує записати вдруге.
 */
export type AttachmentCardStatus = "pending" | "saved" | "dismissed";

export interface AttachmentCardState {
  record: AttachmentCardRecord;
  state: AttachmentCardStatus;
  /** Людина відкрила аркуш перевірки (знімає блок «Записати»). */
  reviewed: boolean;
  /**
   * Колір смужок підходів не прочитався (`setColorBars.ts`): важкість
   * порожня, аркуш просить поставити її руками.
   */
  effortUnread?: boolean;
  /**
   * Вибір людини поза самим записом: категорія витрати для чека
   * (`category`), прийом їжі (`mealType`).
   */
  options?: Record<string, string>;
  /**
   * Ключ ідемпотентності запису, один на картку: повтор після мережевого
   * збою не створює другого чека (`clientScanId`).
   */
  writeKey?: string;
  /** Що сказати після запису, напр. «цей чек уже був у Фініку». */
  savedNote?: string;
}

/** `record`: правки людини в аркуші (вправа, дата, важкість). */
export type AttachmentCardPatch = Partial<
  Pick<
    AttachmentCardState,
    "state" | "reviewed" | "record" | "options" | "savedNote"
  >
>;

/** Схожий запис, який уже є в модулі. */
export interface AttachmentDuplicateNotice {
  text: string;
  /** Наявний запис є чим доповнити. */
  canMerge: boolean;
  /** Точна копія: головна дія «Не записувати». */
  logged: boolean;
}

export function readAttachmentCards(value: unknown): AttachmentCardState[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (c): c is AttachmentCardState =>
      typeof c === "object" &&
      c != null &&
      typeof (c as AttachmentCardState).record === "object" &&
      typeof (c as AttachmentCardState).state === "string",
  );
}

export function readAttachmentThumbs(value: unknown): Array<string | null> {
  if (!Array.isArray(value)) return [];
  return value.map((t) =>
    typeof t === "string" && t.startsWith("data:image/") ? t : null,
  );
}

/**
 * Стеля мініатюр у слоті історії. 20 бесід × 60 повідомлень з 10
 * мініатюрами по ~2,2 КБ дали б понад 26 МБ, тож старі мініатюри
 * обрізаються першими, а текст лишається (спека § Ризики).
 */
export const THUMBS_HISTORY_BUDGET_CHARS = 600_000;

interface WithMessages {
  updatedAt: number;
  messages: Array<{ attachmentThumbs?: unknown; [key: string]: unknown }>;
}

/** Лишає мініатюри найсвіжіших повідомлень у межах бюджету. */
export function capAttachmentThumbs<T extends WithMessages>(
  sessions: T[],
): T[] {
  let left = THUMBS_HISTORY_BUDGET_CHARS;
  const newestFirst = sessions
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s.updatedAt - a.s.updatedAt);
  const out = sessions.slice();
  for (const { s, i } of newestFirst) {
    let changed = false;
    const messages = s.messages
      .slice()
      .reverse()
      .map((m) => {
        if (!Array.isArray(m.attachmentThumbs)) return m;
        const thumbs = m.attachmentThumbs.map((t: unknown) => {
          if (typeof t !== "string") return null;
          if (t.length > left) {
            changed = true;
            return null;
          }
          left -= t.length;
          return t;
        });
        return changed ? { ...m, attachmentThumbs: thumbs } : m;
      })
      .reverse();
    if (changed) out[i] = { ...s, messages };
  }
  return out;
}
