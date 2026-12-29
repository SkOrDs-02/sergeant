/**
 * Status: Active
 *
 * Фаза вкладень у ході HubChat: мініатюри → згода → розпізнавання →
 * картки (спека `docs/work/specs/hubchat-attachments.md` § Конвеєр,
 * § Відповідь чату). Викликається з `useChatSend` до звичайного ходу,
 * винесено окремо через `max-lines` (Hard Rule #18).
 */
import {
  ANALYTICS_EVENTS,
  HEALTH_CONSENT_REQUIRED_MESSAGE,
  deviceDayKey,
  type AttachmentCardRecord,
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
import { trackEvent } from "../../../observability/analytics";
import { captureExceptionWhenReady } from "../../../observability/sentry";
import {
  AttachmentPrepError,
  makeThumbnail,
  prepareAttachmentFiles,
  prepareTableFile,
  tableFormatOf,
} from "./attachmentFiles";
import { buildTableRecord } from "./tableAttachment";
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
  /** Файли не дійшли, але повтор має сенс: композер бере їх назад. */
  onUnsent?: ((files: readonly File[]) => void) | undefined;
}

export type AttachmentPhaseResult =
  | { chatTurn: false }
  | {
      chatTurn: true;
      attachmentContext: string;
      /** Картки-чернетки цієї пачки. */
      cards: AttachmentCardState[];
    };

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

const TABLE_ERRORS: Record<string, string> = {
  TABLE_EMPTY: COPY.tableEmpty,
  TABLE_UNREADABLE: COPY.tableUnreadable,
  TABLE_LEGACY_XLS: COPY.tableLegacyXls,
  TABLE_TOO_MANY_ROWS: COPY.tableTooManyRows,
  TABLE_NOT_WORKOUTS: COPY.tableNotWorkouts,
};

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
  const tableText = code ? TABLE_ERRORS[String(code)] : undefined;
  if (tableText) return tableText;
  if (isApiError(e) && e.kind === "network") return COPY.networkFailed;
  return friendlyChatError(e);
}

/**
 * Чи допоможе повтор того самого файлу. Непридатний файл (завеликий, битий,
 * не таблиця тренувань) у композер не вертаємо: він лише впаде ще раз.
 */
function canResend(e: unknown): boolean {
  if (e instanceof AttachmentPrepError) return false;
  if (!isApiError(e) || e.kind !== "http") return true;
  return e.status >= 500 || [401, 403, 408, 429].includes(e.status);
}

interface UploadStats {
  files: number;
  /** Довжина base64 у тілі запиту; 0, доки файли не підготовлені. */
  chars: number;
  startedAt: number;
  /** Застосунок ховали під час ходу: iPhone обриває такі запити. */
  hidden: boolean;
}

/**
 * Збій розпізнавання раніше не лишав жодного сліду: ні події, ні Sentry.
 * Ідуть лише розміри й час, без імен файлів і вмісту (Hard Rule #21).
 */
function reportPhaseFailure(e: unknown, stats: UploadStats): void {
  if (e instanceof AttachmentPrepError) return;
  const kind = isApiError(e) ? e.kind : "unknown";
  const status = isApiError(e) && e.status ? e.status : undefined;
  trackEvent(ANALYTICS_EVENTS.HUBCHAT_ERROR, {
    kind,
    ...(status ? { status } : {}),
  });
  // Відмови 4xx (квота, вхід, непридатний файл) видно на сервері.
  if (status && status < 500) return;
  captureExceptionWhenReady(new Error(`chat_attachments_failed: ${kind}`), {
    level: "warning",
    tags: { "attachments.kind": kind, "attachments.hidden": stats.hidden },
    extra: {
      status,
      files: stats.files,
      uploadKb: Math.round(stats.chars / 1024),
      latencyMs: Date.now() - stats.startedAt,
      online: navigator.onLine,
    },
  });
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
  onUnsent,
}: AttachmentPhaseInput): Promise<AttachmentPhaseResult> {
  const fail = (message: string): AttachmentPhaseResult => {
    setMessages((m) => [...m, makeErrorMsg(message)]);
    return { chatTurn: false };
  };
  const stats: UploadStats = {
    files: files.length,
    chars: 0,
    startedAt: Date.now(),
    hidden: false,
  };
  const markHidden = () => {
    if (document.visibilityState === "hidden") stats.hidden = true;
  };
  document.addEventListener("visibilitychange", markHidden);
  try {
    const thumbs = await Promise.all(files.map((f) => makeThumbnail(f)));
    patchUserMsg(setMessages, userMsgId, { attachmentThumbs: thumbs });

    if (!(await hasHealthConsent(signal))) {
      onUnsent?.(files);
      return fail(HEALTH_CONSENT_REQUIRED_MESSAGE);
    }
    // Таблиці йдуть окремим ендпоінтом, решта однією пачкою на розпізнавання.
    const media = files.filter((f) => !tableFormatOf(f));
    let records: AttachmentRecord[] = [];
    const cards: AttachmentCardState[] = [];
    if (media.length > 0) {
      const prepared = await prepareAttachmentFiles(media);
      stats.chars = prepared.files.reduce(
        (n, f) => n + f.data_base64.length,
        0,
      );
      ({ records } = await chatApi.recognizeAttachments(
        { files: prepared.files, today: deviceDayKey() },
        { signal },
      ));
      cards.push(
        ...(await Promise.all(
          records
            .filter((r) => r.kind !== "other")
            .map(async (raw) => {
              const { record, effortUnread } = await applySetColorBars(
                raw,
                media,
              );
              return {
                record: withWorkoutAliases(record),
                state: "pending" as const,
                reviewed: false,
                writeKey: crypto.randomUUID(),
                ...(effortUnread ? { effortUnread } : {}),
              };
            }),
        )),
      );
    }
    const tableRecords: AttachmentCardRecord[] = [];
    // Помилка однієї таблиці не губить уже розпізнані (і списані з квоти)
    // картки: вона стає окремим повідомленням, решта карток лишається.
    const tableErrors: string[] = [];
    const unsentTables: File[] = [];
    for (const [index, file] of files.entries()) {
      if (!tableFormatOf(file)) continue;
      try {
        const table = await chatApi.attachmentTable(
          await prepareTableFile(file),
          { signal },
        );
        const record = buildTableRecord(table, index);
        tableRecords.push(record);
        cards.push({
          record,
          state: "pending",
          reviewed: false,
          writeKey: crypto.randomUUID(),
          options: { weightUnit: table.mapping.weightUnit },
        });
      } catch (e) {
        const message = phaseErrorText(e);
        if (message == null) throw e;
        reportPhaseFailure(e, stats);
        if (canResend(e)) unsentTables.push(file);
        tableErrors.push(message);
      }
    }
    if (cards.length > 0) {
      setMessages((m) => [
        ...m,
        { id: newMsgId(), role: "assistant", text: "", attachmentCards: cards },
      ]);
    }
    if (unsentTables.length > 0) onUnsent?.(unsentTables);
    if (tableErrors.length > 0) {
      setMessages((m) => [...m, ...tableErrors.map((t) => makeErrorMsg(t))]);
      // Нічого не розпізнано: хід чату без вкладення був би відповіддю не на те.
      if (cards.length === 0 && records.length === 0)
        return { chatTurn: false };
    }

    if (!needsChatTurn(text, records)) {
      if (cards.length === 0 && tableErrors.length === 0) {
        setMessages((m) => [
          ...m,
          { id: newMsgId(), role: "assistant", text: COPY.nothingFound },
        ]);
      }
      return { chatTurn: false };
    }
    const attachmentContext = contextFor([...records, ...tableRecords], text);
    patchUserMsg(setMessages, userMsgId, { attachmentContext });
    return { chatTurn: true, attachmentContext, cards };
  } catch (e) {
    if (canResend(e)) onUnsent?.(files);
    const message = phaseErrorText(e);
    if (message == null) throw e;
    reportPhaseFailure(e, stats);
    return fail(message);
  } finally {
    document.removeEventListener("visibilitychange", markHidden);
  }
}

function contextFor(
  records: readonly AttachmentCardRecord[],
  text: string,
): string {
  const usable = records.filter((r) => r.status === "ok" && r.data);
  // Перенос між текстом людини і блоком теж рахується в стелю.
  return buildAttachmentContext(
    usable,
    CHAT_MESSAGE_MAX_CHARS - text.length - 2,
  );
}
