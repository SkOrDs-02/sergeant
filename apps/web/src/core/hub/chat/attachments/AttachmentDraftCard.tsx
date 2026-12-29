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
import { AttachmentGatedSave } from "./AttachmentGatedSave";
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
  const warnings = spec.warnings?.(card) ?? [];
  const blocked = (failedChecks > 0 || warnings.length > 0) && !card.reviewed;
  const duplicate =
    card.state === "pending" && record.data
      ? (spec.duplicate?.(record) ?? null)
      : null;
  const blockedReason = record.data
    ? (spec.writeBlocked?.(record) ?? null)
    : null;
  const canWrite = Boolean(spec.write) && !blockedReason;
  const gate = record.data ? (spec.gate?.(record) ?? null) : null;
  const notice =
    card.state === "pending" && canWrite && record.data
      ? (spec.notice?.(record) ?? null)
      : null;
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
          className="mt-1 inline-flex min-h-[44px] items-center text-style-label font-semibold text-text underline underline-offset-2 focus-ring"
        >
          {COPY.upgrade}
        </Link>
      </div>
    );
  }

  const save = async (mode: "new" | "merge" = "new") => {
    if (!spec.write || blockedReason) return;
    setSaving(true);
    setSaveError(false);
    try {
      const note = await spec.write(card, mode);
      onChange(note ? { state: "saved", savedNote: note } : { state: "saved" });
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
      {warnings.map((w) => (
        <p
          key={w}
          className="mt-1 text-style-caption text-warning-strong dark:text-warning"
        >
          {w}
        </p>
      ))}
      {card.state === "saved" && (
        <p className="mt-1 text-style-caption text-muted" role="status">
          {card.savedNote ?? COPY.saved}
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
          {blockedReason && (
            <p className="mt-1 text-style-caption text-muted">
              {blockedReason}
            </p>
          )}
          {canWrite && blocked && (
            <p className="mt-1 text-style-caption text-muted">
              {COPY.reviewFirst}
            </p>
          )}
          {canWrite && duplicate && (
            <p className="mt-1 text-style-caption text-text">
              {duplicate.text}
            </p>
          )}
          {notice && (
            <p className="mt-1 text-style-caption text-text">{notice}</p>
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
            {canWrite && duplicate?.canMerge && (
              <Button
                size="sm"
                disabled={blocked || saving}
                onClick={() => void save("merge")}
              >
                {COPY.mergeExisting}
              </Button>
            )}
            {canWrite && gate && (
              <AttachmentGatedSave
                feature={gate}
                disabled={blocked || saving}
                onSave={() => void save("new")}
              >
                {COPY.save}
              </AttachmentGatedSave>
            )}
            {canWrite && !gate && (
              <Button
                size="sm"
                variant={duplicate ? "outline" : "solid"}
                disabled={blocked || saving}
                onClick={() => void save("new")}
              >
                {duplicate ? COPY.saveSeparate : COPY.save}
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
              variant={duplicate?.logged ? "solid" : "text"}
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
        onChange={onChange}
      />
    </div>
  );
}
