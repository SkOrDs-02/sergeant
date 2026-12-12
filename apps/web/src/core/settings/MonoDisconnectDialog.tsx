/**
 * Діалог відключення Monobank з вибором долі даних (рішення власника
 * 2026-11-29): «Лишити історію» (типово, основна кнопка) або «Видалити
 * операції банку» (деструктивний стиль, явна дія). Оболонка спільна `Modal`
 * (фокус-трап, Esc, повернення фокуса; на touch-екранах стає `Sheet`).
 */
import { Button } from "@shared/components/ui/Button";
import { Modal } from "@shared/components/ui/Modal";
import { messages } from "@shared/i18n/uk";
import { monoFlowErrorMessage } from "@finyk/lib/monoDisconnectFlow";
import type { MonoDisconnectFlow } from "@finyk/hooks/useMonoDisconnectFlow";

interface MonoDisconnectDialogProps {
  flow: MonoDisconnectFlow;
}

export function MonoDisconnectDialog({ flow }: MonoDisconnectDialogProps) {
  const copy = messages.finyk.monoDisconnect;
  const busy = flow.busy !== null;
  const deleteOnly = flow.mode === "deleteOnly";
  // Вибір показуємо, доки банк не відключено: після відключення лишається
  // тільки крок видалення (повтор без нового `disconnect()`).
  const showChoice = !deleteOnly && !flow.disconnected;
  const afterDisconnect = !deleteOnly && flow.disconnected;
  const error = flow.error;
  const errorText = error
    ? monoFlowErrorMessage(error, { afterDisconnect })
    : null;
  // Для «інших» збоїв після відключення текст уже каже, що банк відключено.
  const disconnectedNote =
    afterDisconnect && error && error.kind !== "other"
      ? copy.errors.bankDisconnectedNote
      : null;

  const deleteLabel = error && !showChoice ? copy.retry : copy.deleteLabel;

  const footer = showChoice ? (
    <div className="flex flex-col gap-2">
      <Button
        variant="solid"
        tone="neutral"
        className="w-full h-12"
        disabled={busy}
        loading={flow.busy === "disconnect"}
        onClick={() => void flow.run("keep")}
      >
        {flow.busy === "disconnect" ? copy.disconnecting : copy.keepLabel}
      </Button>
      <Button
        variant="outline"
        tone="danger"
        className="w-full h-12"
        disabled={busy}
        onClick={() => void flow.run("delete")}
      >
        {flow.busy === "delete" ? copy.deleting : copy.deleteLabel}
      </Button>
      <Button
        variant="text"
        className="w-full min-h-[44px]"
        disabled={busy}
        onClick={flow.close}
      >
        {copy.cancel}
      </Button>
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      <Button
        variant="solid"
        tone="danger"
        className="w-full h-12"
        disabled={busy}
        loading={busy}
        onClick={() => void (error ? flow.retry() : flow.run("delete"))}
      >
        {busy ? copy.deleting : deleteLabel}
      </Button>
      <Button
        variant="outline"
        className="w-full h-12"
        disabled={busy}
        onClick={flow.close}
      >
        {deleteOnly ? copy.cancel : copy.close}
      </Button>
    </div>
  );

  return (
    <Modal
      open={flow.open}
      onClose={flow.close}
      size="sm"
      title={deleteOnly ? copy.deleteOnlyTitle : copy.title}
      description={deleteOnly ? copy.deleteOnlyBody : copy.body}
      dismissOnOverlayClick={!busy}
      footer={footer}
    >
      <div className="space-y-3">
        {showChoice && (
          <dl className="space-y-3">
            <div>
              <dt className="text-style-label text-text">{copy.keepLabel}</dt>
              <dd className="text-style-caption text-muted">{copy.keepNote}</dd>
            </div>
            <div>
              <dt className="text-style-label text-text">{copy.deleteLabel}</dt>
              <dd className="text-style-caption text-muted">
                {copy.deleteNote}
              </dd>
            </div>
          </dl>
        )}
        {(disconnectedNote || errorText) && (
          <div
            className="text-style-body text-danger bg-danger/10 rounded-panel px-3 py-2"
            role="alert"
          >
            {disconnectedNote && <p>{disconnectedNote}</p>}
            {errorText && <p>{errorText}</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}
