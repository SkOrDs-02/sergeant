/**
 * Status: Active
 *
 * Лоток вкладень над полем вводу чату: одноразове попередження про
 * приватність, помилка вибору і превʼю вибраних файлів із видаленням.
 */
import { forwardRef } from "react";
import {
  PhotoPrivacyNotice,
  readPhotoPrivacyAck,
} from "@shared/components/ui/PhotoPrivacyNotice";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { ATTACHMENT_ACCEPT, isPdfFile, tableFormatOf } from "./attachmentFiles";
import type { ChatAttachmentsState } from "./useChatAttachments";

/**
 * Свій ключ підтвердження: текст попередження чату говорить про скріни з
 * перепискою й балансами, а не про КБЖВ чи чеки (рішення власника 2026-10-05
 * про окремі ключі для різних текстів).
 */
export const CHAT_ATTACHMENTS_PRIVACY_ACK_KEY =
  "sergeant.hubChat.attachmentsPrivacyAck.v1";

export function isAttachmentsNoticeAcked(): boolean {
  return readPhotoPrivacyAck(CHAT_ATTACHMENTS_PRIVACY_ACK_KEY);
}

interface AttachmentTrayProps {
  attachments: ChatAttachmentsState;
  noticeOpen: boolean;
  onNoticeAck: () => void;
}

/** Прихований `<input type="file">`; ref відкриває системний вибір файлу. */
export const AttachmentFileInput = forwardRef<
  HTMLInputElement,
  { onFiles: (files: File[]) => void }
>(function AttachmentFileInput({ onFiles }, ref) {
  return (
    <input
      ref={ref}
      type="file"
      accept={ATTACHMENT_ACCEPT}
      multiple
      hidden
      data-testid="chat-attachment-input"
      onChange={(e) => {
        const list = Array.from(e.target.files ?? []);
        // Той самий файл можна вибрати знову після видалення з лотка.
        e.target.value = "";
        if (list.length > 0) onFiles(list);
      }}
    />
  );
});

export function AttachmentTray({
  attachments,
  noticeOpen,
  onNoticeAck,
}: AttachmentTrayProps) {
  const { files, previews, error, remove } = attachments;
  if (!noticeOpen && !error && files.length === 0) return null;
  return (
    <div className="px-4 pt-2">
      {noticeOpen && (
        <PhotoPrivacyNotice
          ackKey={CHAT_ATTACHMENTS_PRIVACY_ACK_KEY}
          text={COPY.noticeText}
          tone="nutrition"
          onAck={onNoticeAck}
        />
      )}
      {error && (
        <p
          role="alert"
          className="mb-2 text-style-caption text-danger-strong dark:text-danger"
        >
          {error}
        </p>
      )}
      {files.length > 0 && (
        <ul
          className="flex gap-2 overflow-x-auto pb-1"
          aria-label={COPY.selectedFiles}
        >
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="relative shrink-0">
              {isPdfFile(file) || tableFormatOf(file) ? (
                <div
                  title={file.name}
                  className="flex size-14 items-center justify-center rounded-lg border border-line bg-panel text-style-caption font-semibold text-muted"
                >
                  {isPdfFile(file) ? "PDF" : tableFormatOf(file)?.toUpperCase()}
                </div>
              ) : previews[i] ? (
                <img
                  src={previews[i]}
                  alt={file.name}
                  className="size-14 rounded-lg border border-line object-cover"
                />
              ) : (
                <div className="size-14 rounded-lg border border-line bg-panel" />
              )}
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={`${COPY.remove}: ${file.name}`}
                className="absolute -right-3 -top-3 flex size-[44px] items-center justify-center focus-ring rounded-lg"
              >
                <span
                  aria-hidden
                  className="flex size-5 items-center justify-center rounded-md bg-text text-bg text-style-caption"
                >
                  ×
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
