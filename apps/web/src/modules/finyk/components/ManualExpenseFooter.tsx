/**
 * Last validated: 2026-09-12
 * Status: Active
 *
 * Футер {@link ManualExpenseSheet}. Винесено окремо, щоб аркуш лишався
 * під Hard Rule #18 (`max-lines: 600`).
 *
 * `Sheet` рендерить футер поза `<form>`, тож кнопки тут не є submit-ами:
 * батько передає вже готові обробники, що звертаються до
 * `useApiForm.submit` (той усе одно проходить zod-валідацію).
 *
 * `onDelete` приходить уже звʼязаним з id — рішення «що саме видаляти» і
 * «чи закривати аркуш» належить батьку, а не футеру. `null` означає, що
 * видалення недоступне: або це створення нового запису, або викликач не
 * дав обробника.
 */
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";

const copy = messages.finyk.manualExpenseSheet;

export interface ManualExpenseFooterProps {
  isEditing: boolean;
  isSubmitting: boolean;
  /**
   * Сховище ще прогрівається (холодний старт): кнопки збереження неактивні, а
   * головна показує спінер.
   */
  storageLoading?: boolean;
  /** Підпис кнопки збереження в режимі створення (заголовок аркуша). */
  createLabel: string;
  onSubmit: () => void;
  onSubmitKeepOpen: () => void;
  onDelete: (() => void) | null;
  /** «Дублювати» запис, що редагується; `null`/відсутнє: кнопки немає. */
  onDuplicate?: (() => void) | null;
}

export function ManualExpenseFooter({
  isEditing,
  isSubmitting,
  storageLoading = false,
  createLabel,
  onSubmit,
  onSubmitKeepOpen,
  onDelete,
  onDuplicate = null,
}: ManualExpenseFooterProps) {
  return (
    <div className="space-y-2">
      {/* Без «Скасувати»: закриває хрестик аркуша, свайп і Esc. */}
      <Button
        className="w-full"
        onClick={onSubmit}
        disabled={isSubmitting}
        loading={storageLoading}
        tone="ink"
        variant="solid"
      >
        {isEditing ? copy.save : createLabel}
      </Button>
      {/* UX-15 batch entry — лише при створенні: у режимі редагування
          «додати ще» не має предмета. */}
      {!isEditing ? (
        <Button
          variant="ghost"
          className="w-full"
          onClick={onSubmitKeepOpen}
          disabled={isSubmitting || storageLoading}
        >
          {copy.saveAndAddMore}
        </Button>
      ) : null}
      {isEditing && (onDuplicate || onDelete) ? (
        <div className="flex gap-2">
          {onDuplicate ? (
            <Button
              variant="ghost"
              className="flex-1"
              onClick={onDuplicate}
              disabled={isSubmitting}
            >
              {finykOpsMessages.batch.duplicate}
            </Button>
          ) : null}
          {onDelete ? (
            <Button
              variant="ghost"
              className="flex-1 text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
              onClick={onDelete}
              disabled={isSubmitting}
            >
              {copy.delete}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
