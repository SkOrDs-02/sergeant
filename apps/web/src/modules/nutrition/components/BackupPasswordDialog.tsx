/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Діалог пароля бекапу. `InputDialog` скидає поле лише при `open: false → true`,
 * а кроки «Пароль» → «Повтори пароль» → «Паролі не збіглись» йдуть при
 * `open: true`, тож без `key` на другому кроці в полі стояв би перший пароль
 * і одруківка «підтверджувалась» би сама. `key` від кроку дає порожнє поле.
 */
import { InputDialog } from "@shared/components/ui/InputDialog";
import { messages } from "@shared/i18n/uk";
import type { BackupPasswordDialogState } from "../hooks/useNutritionUiState";

const COPY = messages.nutrition.backupDialog;

interface BackupPasswordDialogProps {
  dialog: BackupPasswordDialogState | null;
  onConfirm: (password: string) => void | Promise<void>;
  onCancel: () => void;
}

export function BackupPasswordDialog({
  dialog,
  onConfirm,
  onCancel,
}: BackupPasswordDialogProps) {
  return (
    <InputDialog
      key={`${dialog?.mode ?? ""}|${dialog?.title ?? ""}|${dialog?.description ?? ""}`}
      open={!!dialog}
      title={dialog?.title || ""}
      description={dialog?.description || ""}
      type="password"
      placeholder={COPY.placeholder}
      confirmLabel={
        dialog?.mode === "download"
          ? COPY.decrypt
          : dialog?.firstPassword !== undefined
            ? COPY.encrypt
            : COPY.next
      }
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
