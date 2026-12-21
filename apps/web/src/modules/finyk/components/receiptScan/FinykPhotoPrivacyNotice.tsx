/**
 * Last validated: 2026-12-21
 * Status: Active
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import {
  PhotoPrivacyNotice,
  readPhotoPrivacyAck,
} from "@shared/components/ui/PhotoPrivacyNotice";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";

const copy = finykOpsMessages.photoPrivacy;
// Старе спільне підтвердження не переносимо на жоден тип документа.
export const BANK_PHOTO_PRIVACY_ACK_KEY = "sergeant.finyk.bankPrivacyAck.v1";
export const RECEIPT_PHOTO_PRIVACY_ACK_KEY =
  "sergeant.finyk.receiptPrivacyAck.v1";
const keys = {
  bank: BANK_PHOTO_PRIVACY_ACK_KEY,
  receipt: RECEIPT_PHOTO_PRIVACY_ACK_KEY,
};
type Kind = keyof typeof keys;

export function readFinykPhotoPrivacyAck(kind: Kind): boolean {
  return readPhotoPrivacyAck(keys[kind]);
}

function LocalPhoto({
  file,
  onLoad,
  onError,
}: {
  file: File;
  onLoad: () => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!ref.current || !URL.createObjectURL) return;
    const url = URL.createObjectURL(file);
    ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <img
      ref={ref}
      onLoad={onLoad}
      onError={onError}
      alt={file.name}
      className="max-h-64 w-full object-contain"
    />
  );
}

export function FinykPhotoPrivacyNotice({
  kind,
  files,
  onReplace,
  onCancel,
  onAck,
}: {
  kind: Kind;
  files: readonly File[];
  onReplace: () => void;
  onCancel: () => void;
  onAck: () => void;
}) {
  const [loaded, setLoaded] = useState<File[]>([]);
  const [failed, setFailed] = useState<File | null>(null);
  const hasError = failed !== null && files.includes(failed);
  const ready = !hasError && files.every((file) => loaded.includes(file));
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {files.map((file, index) => (
          <LocalPhoto
            key={index}
            file={file}
            onLoad={() =>
              setLoaded((previous) => [
                ...previous.filter(
                  (item) => item !== file && files.includes(item),
                ),
                file,
              ])
            }
            onError={() => setFailed(file)}
          />
        ))}
      </div>
      {hasError && (
        <p
          role="alert"
          className="text-style-body text-danger-strong dark:text-danger"
        >
          {copy.previewError}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onReplace}>
          {copy.replace}
        </Button>
        <Button variant="text" className="flex-1" onClick={onCancel}>
          {copy.cancel}
        </Button>
      </div>
      <fieldset
        disabled={!ready}
        className="min-w-0 [&_button:disabled]:opacity-60 [&>div]:rounded-panel [&>div]:border-0 [&>div]:bg-panel [&_button]:text-text"
      >
        <PhotoPrivacyNotice
          ackKey={keys[kind]}
          text={copy[kind]}
          tone="finyk"
          onAck={onAck}
          blockingAnalysis
        />
      </fieldset>
    </div>
  );
}
