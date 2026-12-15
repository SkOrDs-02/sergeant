/**
 * «Сфотографувати етикетку»: модель читає таблицю харчової цінності і
 * заповнює поля на 100 г (spec nutrition-shared-products Р6, Р10, Р11).
 *
 * AI-CONTEXT: фото ніде не зберігається, сервер лише передає його моделі.
 * Поля після розпізнавання лишаються редагованими: людина звіряє числа з
 * етикеткою до збереження. Ліміт окремий від фото страв (`week:label`,
 * Free 10 на тиждень), тож 429 `AI_LABEL_QUOTA` має власний текст.
 *
 * Status: Active
 * Last validated: 2026-12-15
 */
import { useRef, useState } from "react";
import type { NutritionLabel } from "@sergeant/shared";
import { nutritionApi } from "@shared/api";
import { Button } from "@shared/components/ui/Button";
import {
  compressImageFile,
  IMAGE_NOT_UPLOAD_READY_COPY,
  isUploadReadyImageType,
} from "@shared/lib/media/compressImage";
import { failedCopy } from "@shared/i18n/failedCopy";
import { isQuotaError } from "../../../../core/billing/quotaError";
import { fileToBase64 } from "../../lib/fileToBase64";
import { formatNutritionError } from "../../lib/nutritionErrors";

export const LABEL_QUOTA_MESSAGE =
  "Фото етикеток на цей тиждень закінчились. Введи числа вручну або спробуй у понеділок.";
// Заміри на стенді 2026-12-14: та сама етикетка кефіру, знята з текстом
// упоперек кадру, дала білок 0,7 замість 2,75; рівно знята прочиталась
// без помилок. Тому підказка про кут, а не про якість камери.
const LABEL_HINT = "Знімай таблицю рівно, щоб текст ішов зліва направо.";
export const NOT_A_LABEL_MESSAGE =
  "Не бачу таблиці харчової цінності. Сфотографуй її ближче й рівно.";

interface LabelPhotoButtonProps {
  onRecognized: (label: NutritionLabel) => void;
}

export function LabelPhotoButton({ onRecognized }: LabelPhotoButtonProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");

  async function handleFile(file: File | null | undefined) {
    if (!file) return;
    setBusy(true);
    setErr("");
    setStatus("");
    try {
      const compressed = await compressImageFile(file).catch(() => null);
      const effective = compressed ?? file;
      // HEIC, який браузер не перекодував, несе GPS у метаданих: далі не йде.
      if (!isUploadReadyImageType(effective.type)) {
        setErr(IMAGE_NOT_UPLOAD_READY_COPY);
        return;
      }
      const res = await nutritionApi.analyzeLabel({
        image_base64: await fileToBase64(effective),
        mime_type: effective.type || "image/jpeg",
        locale: "uk-UA",
      });
      if (!res.isLabel || !res.label) {
        setErr(NOT_A_LABEL_MESSAGE);
        return;
      }
      onRecognized(res.label);
      setStatus("Заповнив поля з етикетки. Звір числа перед збереженням.");
    } catch (error) {
      setErr(
        isQuotaError(error, "AI_LABEL_QUOTA")
          ? LABEL_QUOTA_MESSAGE
          : formatNutritionError(error, failedCopy("розпізнати етикетку")),
      );
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-1">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        data-testid="label-photo-input"
        onChange={(event) => void handleFile(event.target.files?.[0])}
      />
      <Button
        type="button"
        variant="outline"
        className="w-full min-h-[44px]"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? "Читаю етикетку…" : "Сфотографувати етикетку"}
      </Button>
      {!status && !err && (
        <p className="text-style-caption text-muted">{LABEL_HINT}</p>
      )}
      {status && (
        <p className="text-style-caption text-muted" role="status">
          {status}
        </p>
      )}
      {err && (
        <p
          className="text-style-caption text-danger-strong dark:text-danger"
          role="alert"
        >
          {err}
        </p>
      )}
    </div>
  );
}
