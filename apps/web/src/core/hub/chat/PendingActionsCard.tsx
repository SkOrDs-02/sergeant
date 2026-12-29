/**
 * Status: Active
 *
 * Картка згоди в стрічці: що Сержант хоче записати, з відповіддю тоді, коли
 * людині зручно. Замінює діалог на ходах із файлом (`pendingActions.ts`).
 */
import { ASSISTANT_CAPABILITIES } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { isDeletionTool } from "../../lib/hubChatActionCards";
import {
  isPendingExpired,
  isUndoTargetChanged,
  readPendingActions,
} from "./pendingActions";

const LABEL_BY_ID = new Map(
  ASSISTANT_CAPABILITIES.map((c) => [c.id, c.label] as const),
);

export function PendingActionsCard({
  value,
  onAnswer,
}: {
  value: unknown;
  onAnswer?: ((confirmed: boolean) => void) | undefined;
}) {
  const pending = readPendingActions(value);
  // Після згоди результат показують звичайні картки дій.
  if (!pending || pending.state === "done") return null;
  const open = pending.state === "pending";
  const blocked = !open
    ? null
    : isPendingExpired(pending)
      ? COPY.pendingExpired
      : isUndoTargetChanged(pending)
        ? COPY.pendingUndoChanged
        : null;
  const danger = pending.calls.some((c) => isDeletionTool(c.name));

  return (
    <div
      className="mt-2 rounded-panel border border-line px-3 py-2"
      data-testid="pending-actions-card"
    >
      {open && !blocked && (
        <p className="text-style-label font-semibold text-text">
          {COPY.pendingTitle}
        </p>
      )}
      <ul className="mt-1 space-y-1">
        {pending.items.map((item, i) => (
          <li key={`${item.name}_${i}`} className="text-style-body text-text">
            {LABEL_BY_ID.get(item.name) ?? item.name}
            {item.summary && (
              <span className="block text-style-caption text-muted">
                {item.summary}
              </span>
            )}
          </li>
        ))}
      </ul>
      {!open && (
        <p className="mt-1 text-style-caption text-muted" role="status">
          {COPY.pendingDismissed}
        </p>
      )}
      {blocked && (
        <p className="mt-1 text-style-caption text-muted">{blocked}</p>
      )}
      {open && !blocked && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            tone={danger ? "danger" : undefined}
            onClick={() => onAnswer?.(true)}
          >
            {COPY.pendingConfirm}
          </Button>
          <Button size="sm" variant="text" onClick={() => onAnswer?.(false)}>
            {COPY.pendingDismiss}
          </Button>
        </div>
      )}
    </div>
  );
}
