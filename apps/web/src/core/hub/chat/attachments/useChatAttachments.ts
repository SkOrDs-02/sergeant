/**
 * Status: Active
 *
 * Вибрані, але ще не надіслані файли композера чату.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRegisterDirtyState } from "@shared/hooks/useRegisterDirtyState";
import { addAttachmentFiles } from "./attachmentFiles";

export interface ChatAttachmentsState {
  files: File[];
  /** Object URL для превʼю кожного файлу, в тому ж порядку. */
  previews: string[];
  error: string | null;
  add: (added: readonly File[]) => void;
  remove: (index: number) => void;
  clear: () => void;
  /** Повертає файли після невдалого ходу, якщо людина не вибрала нових. */
  restore: (files: readonly File[]) => void;
  setError: (error: string | null) => void;
}

/** Те, що бере з композера хід чату. */
export type SendableAttachments = Pick<
  ChatAttachmentsState,
  "files" | "clear" | "restore"
>;

export function useChatAttachments(): ChatAttachmentsState {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Файл без тексту теж незбережений ввід: сторінка його не відновить.
  useRegisterDirtyState(files.length > 0);

  const previews = useMemo(
    () =>
      files.map((f) =>
        typeof URL.createObjectURL === "function" ? URL.createObjectURL(f) : "",
      ),
    [files],
  );
  useEffect(
    () => () => {
      for (const url of previews) {
        if (url) URL.revokeObjectURL(url);
      }
    },
    [previews],
  );

  const add = useCallback(
    (added: readonly File[]) => {
      const next = addAttachmentFiles(files, added);
      setFiles(next.files);
      setError(next.error);
    },
    [files],
  );
  const remove = useCallback((index: number) => {
    setFiles((cur) => cur.filter((_, i) => i !== index));
    setError(null);
  }, []);
  const clear = useCallback(() => {
    setFiles([]);
    setError(null);
  }, []);

  const restore = useCallback((failed: readonly File[]) => {
    setFiles((cur) => (cur.length > 0 ? cur : [...failed]));
  }, []);

  return { files, previews, error, add, remove, clear, restore, setError };
}
