/**
 * Status: Active
 *
 * Картка-чернетка одного розпізнаного запису (спека
 * `docs/work/specs/hubchat-attachments.md` § Картка й підтвердження).
 * Автозапису немає: пише лише «Записати». Поки є підсумки, що не
 * зійшлись, «Записати» недоступне, доки людина не відкрила аркуш.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { specFor, type AttachmentKindSpec } from "./attachmentKinds";
import { AttachmentReviewSheet } from "./AttachmentReviewSheet";
import type {
  AttachmentCardPatch,
  AttachmentCardState,
} from "./attachmentTypes";

interface AttachmentDraftCardProps {
  card: AttachmentCardState;
  onChange: (patch: AttachmentCardPatch) => void;
  /** Для тестів; у застосунку спеку дає реєстр за `kind`. */
  spec?: AttachmentKindSpec | undefined;
}

export function AttachmentDraftCard({
  card,
  onChange,
  spec = specFor(card.record.kind),
}: AttachmentDraftCardProps) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const { record } = card;
  const failedChecks = record.checks.filter((c) => !c.ok).length;
  const blocked = failedChecks > 0 && !card.reviewed;
  const title = `${spec.title}${record.sourceApp ? `, ${record.sourceApp}` : ""}`;

  if (record.status === "quota_exceeded" || !record.data) {
    return (
      <div className="mt-2 rounded-panel border border-line px-3 py-2">
        <p className="text-style-label font-semibold text-text">{title}</p>
        <p className="mt-1 text-style-caption text-muted">
          {COPY.quotaExceeded}
        </p>
        <Link
          to="/pricing"
          className="mt-1 inline-flex min-h-11 items-center text-style-label font-semibold text-text underline underline-offset-2 focus-ring"
        >
          {COPY.upgrade}
        </Link>
      </div>
    );
  }

  const save = async () => {
    if (!spec.write) return;
    setSaving(true);
    setSaveError(false);
    try {
      await spec.write(record);
      onChange({ state: "saved" });
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="mt-2 rounded-panel border border-line px-3 py-2"
      data-testid="attachment-card"
    >
      <p className="text-style-label font-semibold text-text">{title}</p>
      {spec.summary(record) && (
        <p className="mt-0.5 text-style-body text-text">
          {spec.summary(record)}
        </p>
      )}
      {failedChecks > 0 && (
        <p className="mt-1 text-style-caption text-warning-strong dark:text-warning">
          {COPY.checksWarning(failedChecks)}
        </p>
      )}
      {card.state === "saved" && (
        <p className="mt-1 text-style-caption text-muted" role="status">
          {COPY.saved}
        </p>
      )}
      {card.state === "dismissed" && (
        <p className="mt-1 text-style-caption text-muted">{COPY.dismissed}</p>
      )}
      {card.state === "pending" && (
        <>
          {!spec.write && (
            <p className="mt-1 text-style-caption text-muted">
              {COPY.writerMissing}
            </p>
          )}
          {spec.write && blocked && (
            <p className="mt-1 text-style-caption text-muted">
              {COPY.reviewFirst}
            </p>
          )}
          {saveError && (
            <p
              role="alert"
              className="mt-1 text-style-caption text-danger-strong dark:text-danger"
            >
              {COPY.saveFailed}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {spec.write && (
              <Button
                size="sm"
                disabled={blocked || saving}
                onClick={() => void save()}
              >
                {COPY.save}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setReviewOpen(true);
                if (!card.reviewed) onChange({ reviewed: true });
              }}
            >
              {COPY.review}
            </Button>
            <Button
              size="sm"
              variant="text"
              onClick={() => onChange({ state: "dismissed" })}
            >
              {COPY.dismiss}
            </Button>
          </div>
        </>
      )}
      <AttachmentReviewSheet
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        card={card}
        spec={spec}
      />
    </div>
  );
}
