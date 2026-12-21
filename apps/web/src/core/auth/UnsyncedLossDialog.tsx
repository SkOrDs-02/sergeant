/**
 * Last validated: 2026-10-02
 * Status: Active
 *
 * Діалог «є незбережені записи» перед виходом з акаунта (аудит 2026-10-01,
 * `data-19`). Його рендерить `AuthProvider`, а не екран: вихід стирає
 * локальну БД разом із чергою синку з БУДЬ-ЯКОГО місця (Профіль, палітра
 * команд, екран видалення акаунта), тож питання мусить жити в самому
 * `logout()`, а не в тому, хто його викликав.
 *
 * Окремий файл і `React.lazy` в `AuthContext`: провайдер eager, а діалог
 * потрібен раз на кілька місяців — тягнути його в критичний шлях не варто.
 *
 * `@sergeant/shared` (`pluralUa`) імпортує саме цей ліниво завантажуваний
 * файл, а НЕ `AuthContext`: runtime-імпорт зі `@sergeant/shared` у самому
 * `AuthContext` дає білий екран на буті (див. `apps/web/AGENTS.md`).
 */
import { pluralUa, type UaPluralForms } from "@sergeant/shared";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { messages } from "@shared/i18n/uk";

/** «1 запис» / «2 записи» / «5 записів» — не бінарна форма. */
const UNSYNCED_RECORD_FORMS: UaPluralForms = {
  one: "запис",
  few: "записи",
  many: "записів",
};

export interface UnsyncedLossDialogProps {
  /** Скільки записів не доїхало на сервер (pending + dead_letter + rejected). */
  readonly pending: number;
  /**
   * Скільки з них анонімні рядки незавершеного переносу в профіль (`data-46`):
   * мережа їх не врятує, тож діалог додає підказку про повтор переносу.
   */
  readonly anonymous?: number;
  readonly unknown?: boolean;
  readonly confirmLabel?: string;
  readonly onResolve: (proceed: boolean) => void;
}

export default function UnsyncedLossDialog({
  pending,
  anonymous = 0,
  unknown = false,
  confirmLabel,
  onResolve,
}: UnsyncedLossDialogProps) {
  const m = messages.unsyncedLoss;
  const hint = anonymous > 0 ? ` ${m.anonymousHint}` : "";
  return (
    <ConfirmDialog
      open
      danger
      // Вихід може стартувати з екрана замка (z-300): без підйому діалог
      // лишається під ним, а `logout()` чекає відповіді вічно.
      elevated
      title={unknown ? m.unknownTitle : m.title}
      description={
        unknown
          ? m.unknownWarning + hint
          : `${pending} ${pluralUa(pending, UNSYNCED_RECORD_FORMS)} ${m.notSavedSuffix} ${m.warning}${hint}`
      }
      confirmLabel={confirmLabel ?? m.confirm}
      cancelLabel={m.cancel}
      onConfirm={() => onResolve(true)}
      onCancel={() => onResolve(false)}
    />
  );
}
