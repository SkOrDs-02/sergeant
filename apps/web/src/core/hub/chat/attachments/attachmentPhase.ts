/**
 * Status: Active
 *
 * Фаза вкладень у ході HubChat: мініатюри → згода → розпізнавання →
 * картки (спека `docs/work/specs/hubchat-attachments.md` § Конвеєр,
 * § Відповідь чату). Викликається з `useChatSend` до звичайного ходу,
 * винесено окремо через `max-lines` (Hard Rule #18).
 */
import {
  HEALTH_CONSENT_REQUIRED_MESSAGE,
  deviceDayKey,
  type AttachmentRecord,
} from "@sergeant/shared";
import { chatApi, isApiError, meApi } from "@shared/api";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";

import {
  friendlyChatError,
  makeErrorMsg,
  newMsgId,
  type ChatMessage,
} from "../../../lib/hubChatUtils";
import {
  AttachmentPrepError,
  makeThumbnail,
  prepareAttachmentFiles,
} from "./attachmentFiles";
import {
  CHAT_MESSAGE_MAX_CHARS,
  buildAttachmentContext,
  needsChatTurn,
} from "./attachmentContext";
import type { AttachmentCardState } from "./attachmentTypes";
import { applySetColorBars } from "./applySetColorBars";
import { withWorkoutAliases } from "./workoutAttachment";

type SetMessages = (updater: (m: ChatMessage[]) => ChatMessage[]) => void;

export interface AttachmentPhaseInput {
  files: readonly File[];
  /** Текст, який людина додала до файлів (може бути порожнім). */
  text: string;
  /** Id уже доданого повідомлення людини: сюди лягають мініатюри. */
  userMsgId: string;
  setMessages: SetMessages;
  signal: AbortSignal;
}

export type AttachmentPhaseResult =
  { chatTurn: false } | { chatTurn: true; attachmentContext: string };

function patchUserMsg(
  setMessages: SetMessages,
  id: string,
  patch: Partial<ChatMessage>,
): void {
  setMessages((m) => m.map((x) => (x.id === id ? { ...x, ...patch } : x)));
}

function isAbort(e: unknown): boolean {
  return (
    (isApiError(e) && e.kind === "aborted") ||
    (e as { name?: string } | null)?.name === "AbortError"
  );
}

/** Текст помилки для бульбашки; `null` для скасування (його показує хід). */
function phaseErrorText(e: unknown): string | null {
  if (isAbort(e)) return null;
  if (e instanceof AttachmentPrepError) return e.message;
  if (isApiError(e) && e.status === 503) return COPY.disabled;
  // Клієнт ловить ці ліміти сам; сервер лише страхує (інший клієнт, баг).
  const code = isApiError(e)
    ? (e.body as { code?: unknown } | null)?.code
    : null;
  if (code === "PDF_TOO_MANY_PAGES") return COPY.pdfTooManyPages;
  if (code === "PDF_UNREADABLE") return COPY.pdfUnreadable;
  if (code === "TOO_LARGE") return COPY.tooBig;
  return friendlyChatError(e);
}

/**
 * Без згоди на дані про здоровʼя файл до моделі не йде: тип стає відомий
 * лише після розпізнавання. Якщо налаштування не прочитались, рішення
 * лишаємо серверу (`requireHealthConsent` віддасть 403).
 */
async function hasHealthConsent(signal: AbortSignal): Promise<boolean> {
  try {
    const prefs = await meApi.getPreferences({ signal });
    return prefs.healthDataConsent === true;
  } catch (e) {
    if (isAbort(e)) throw e;
    return true;
  }
}

export async function runAttachmentPhase({
  files,
  text,
  userMsgId,
  setMessages,
  signal,
}: AttachmentPhaseInput): Promise<AttachmentPhaseResult> {
  const fail = (message: string): AttachmentPhaseResult => {
    setMessages((m) => [...m, makeErrorMsg(message)]);
    return { chatTurn: false };
  };
  try {
    const thumbs = await Promise.all(files.map((f) => makeThumbnail(f)));
    patchUserMsg(setMessages, userMsgId, { attachmentThumbs: thumbs });

    if (!(await hasHealthConsent(signal))) {
      return fail(HEALTH_CONSENT_REQUIRED_MESSAGE);
    }
    const prepared = await prepareAttachmentFiles(files);
    const { records } = await chatApi.recognizeAttachments(
      { files: prepared.files, today: deviceDayKey() },
      { signal },
    );

    const cards: AttachmentCardState[] = await Promise.all(
      records
        .filter((r) => r.kind !== "other")
        .map(async (raw) => {
          const { record, effortUnread } = await applySetColorBars(raw, files);
          return {
            record: withWorkoutAliases(record),
            state: "pending" as const,
            reviewed: false,
            writeKey: crypto.randomUUID(),
            ...(effortUnread ? { effortUnread } : {}),
          };
        }),
    );
    if (cards.length > 0) {
      setMessages((m) => [
        ...m,
        { id: newMsgId(), role: "assistant", text: "", attachmentCards: cards },
      ]);
    }

    if (!needsChatTurn(text, records)) {
      if (cards.length === 0) {
        setMessages((m) => [
          ...m,
          { id: newMsgId(), role: "assistant", text: COPY.nothingFound },
        ]);
      }
      return { chatTurn: false };
    }
    const attachmentContext = contextFor(records, text);
    patchUserMsg(setMessages, userMsgId, { attachmentContext });
    return { chatTurn: true, attachmentContext };
  } catch (e) {
    const message = phaseErrorText(e);
    if (message == null) throw e;
    return fail(message);
  }
}

function contextFor(
  records: readonly AttachmentRecord[],
  text: string,
): string {
  const usable = records.filter((r) => r.status === "ok" && r.data);
  // Перенос між текстом людини і блоком теж рахується в стелю.
  return buildAttachmentContext(
    usable,
    CHAT_MESSAGE_MAX_CHARS - text.length - 2,
  );
}
