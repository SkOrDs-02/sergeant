import type { Request, Response } from "express";
import { ExternalServiceError } from "../../obs/errors.js";
import type { ValidateImageError } from "../../lib/imageMagic.js";

/**
 * Модель віддала обірваний / не-JSON вивід або порожній результат. Це збій
 * апстріму, а не відповідь: 502 `AI_BAD_OUTPUT` проходить через `errorHandler`
 * (спільний конверт), `requireAiQuota` повертає квоту (5xx refundable), а
 * хендлер не записує грант refine-photo. Сирий вивід моделі в клієнта не йде;
 * у `cause` лише службова причина для логу (без тексту моделі, Hard Rule #21).
 */
export function makeAiBadOutputError(
  res: Response,
  endpoint: string,
): ExternalServiceError {
  // Маркер для `requireAiQuota` / refine-гранту: це 5xx, але виклик моделі
  // оплачено, тож повернення обмежене (денна стеля, грант не повертається).
  res.locals ??= {};
  res.locals["aiBadOutput"] = true;
  return new ExternalServiceError(
    "Сержант не зміг розібрати відповідь. Спробуй ще раз.",
    {
      status: 502,
      code: "AI_BAD_OUTPUT",
      cause: { message: `ai bad output: ${endpoint}`, endpoint },
    },
  );
}

/**
 * Модель уперлася в `max_tokens` (OpenRouter `finish_reason: "length"`,
 * Anthropic `stop_reason: "max_tokens"`). Такий вивід обірваний посеред JSON,
 * і хендлер віддає 502 `AI_BAD_OUTPUT`; без окремого логу це не відрізнити від
 * сміття у відповіді моделі.
 */
export function isMaxTokensCut(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as {
    stop_reason?: unknown;
    choices?: Array<{ finish_reason?: unknown } | undefined>;
  };
  if (r.stop_reason === "max_tokens") return true;
  return Array.isArray(r.choices) && r.choices[0]?.finish_reason === "length";
}

/** Розібраний JSON має форму обʼєкта чи масиву (не `null`, не примітив). */
export function isParsedJson(parsed: unknown): boolean {
  return parsed !== null && typeof parsed === "object";
}

/** Непорожній обʼєкт (не масив): мінімальна форма відповіді vision-моделі. */
export function isNonEmptyObject(parsed: unknown): boolean {
  return (
    parsed !== null &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    Object.keys(parsed as object).length > 0
  );
}

/**
 * Відмова валідації кадру (413/415) у спільному конверті `errorHandler`:
 * `{error, message, code, requestId}` плюс наявні поля `detail`,
 * `declared_mime`, `detected_mime` (клієнти й тести читають їх далі).
 */
export function sendPhotoRejection(
  req: Request,
  res: Response,
  validation: ValidateImageError,
): void {
  const status = validation.code === "TOO_LARGE" ? 413 : 415;
  res.status(status).json({
    error: validation.detail,
    message: validation.detail,
    code: validation.code,
    requestId: (req as Request & { requestId?: string }).requestId,
    detail: validation.detail,
    ...(validation.code === "MAGIC_MISMATCH"
      ? {
          declared_mime: validation.declaredMime,
          detected_mime: validation.detectedMime,
        }
      : {}),
  });
}
