/**
 * Status: Active
 *
 * POST /api/chat/attachments/recognize: пачка файлів із чату → записи
 * стандартного конверта. Нічого не пише в БД, крім лічильників квоти;
 * картки й запис робить web після підтвердження людиною (спека
 * `docs/work/specs/hubchat-attachments.md`).
 *
 * Hard Rule #21: ні base64, ні розпізнаний текст не логуються. У лог іде
 * лише кількість файлів, типи записів і модель.
 */
import type { Request, Response } from "express";
import {
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_PDF_MIME,
  ATTACHMENTS_MAX_BATCH_BYTES,
  ATTACHMENTS_MAX_FILE_BYTES,
  AttachmentRecognizeRequestSchema,
  AttachmentRecognizeResponseSchema,
  type AttachmentRecord,
  type AttachmentTrainingPlan,
  type AttachmentWorkout,
  type ReceiptDraft,
} from "@sergeant/shared";
import { parseBody } from "../../http/validate.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { abortOnClientClose } from "../../http/clientAbort.js";
import { validateImageBase64 } from "../../lib/imageMagic.js";
import {
  AppError,
  ExternalServiceError,
  UnauthorizedError,
} from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import { env } from "../../env.js";
import {
  isNonEmptyObject,
  makeAiBadOutputError,
} from "../nutrition/aiOutput.js";
import { receiptChecks, workoutChecks } from "./checks.js";
import { matchExercises, type NamedExercise } from "./exerciseMatch.js";
import { validatePdfBase64 } from "./pdfFile.js";
import { normalizeRecognition, type RecognizedRecord } from "./normalize.js";
import {
  chargeAttachmentsQuota,
  meterForKind,
  precheckAttachmentsQuota,
  quotaCodeFor,
  refundAttachmentsPrecheck,
  type AttachmentMeter,
} from "./quota.js";
import {
  attachmentsViaOpenRouter,
  callAttachmentsVision,
  type AttachmentImage,
} from "./visionClient.js";

type WithSessionUser = Request & { user?: { id: string } };

const ALLOWED_MIMES: ReadonlySet<string> = new Set(ATTACHMENT_MIME_TYPES);

/** Аварійний вимикач (`CHAT_ATTACHMENTS_ENABLED`, за замовчуванням увімкнено). */
export function attachmentsEnabled(): boolean {
  const v = env.CHAT_ATTACHMENTS_ENABLED?.trim().toLowerCase();
  return !(v === "false" || v === "0" || v === "off");
}

function checksFor(r: RecognizedRecord): AttachmentRecord["checks"] {
  if (r.kind === "workout") return workoutChecks(r.data as AttachmentWorkout);
  if (r.kind === "receipt") return receiptChecks(r.data as ReceiptDraft);
  return [];
}

function exercisesOf(r: RecognizedRecord): NamedExercise[] {
  if (r.kind === "workout") return (r.data as AttachmentWorkout).exercises;
  if (r.kind === "training_plan") {
    return (r.data as AttachmentTrainingPlan).days.flatMap((d) => d.exercises);
  }
  return [];
}

/** Порожня відповідь моделі все одно коштувала виклику: один запис «інше». */
function orUnrecognized(
  records: RecognizedRecord[],
  fileCount: number,
): RecognizedRecord[] {
  if (records.length > 0) return records;
  return [
    {
      kind: "other",
      sourceApp: null,
      files: Array.from({ length: fileCount }, (_, i) => i),
      confidence: 0,
      data: { description: "Не вдалося розпізнати вміст файлів." },
    },
  ];
}

export default async function recognizeAttachmentsHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as WithSessionUser).user?.id;
  if (!userId) throw new UnauthorizedError("Потрібна авторизація");

  if (
    env.LLM_ATTACHMENTS_PROVIDER !== "stub" &&
    !attachmentsViaOpenRouter() &&
    !env.ANTHROPIC_API_KEY
  ) {
    throw new ExternalServiceError(
      "Розпізнавання вкладень тимчасово недоступне. Спробуй пізніше.",
      { status: 503, code: "ATTACHMENTS_VISION_UNAVAILABLE" },
    );
  }

  const { files, today } = parseBody(AttachmentRecognizeRequestSchema, req);

  const images: AttachmentImage[] = [];
  let batchBytes = 0;
  for (const [index, f] of files.entries()) {
    const b64 = f.data_base64.trim();
    if (f.mime_type === ATTACHMENT_PDF_MIME) {
      // PDF перевіряється до квоти й моделі: розмір, підпис, сторінки.
      const pdf = await validatePdfBase64(b64);
      if (!pdf.ok) {
        throw new AppError(pdf.message, { status: pdf.status, code: pdf.code });
      }
      batchBytes += pdf.sizeBytes;
      images.push({ base64: b64, mediaType: ATTACHMENT_PDF_MIME });
      continue;
    }
    const v = validateImageBase64(b64, f.mime_type, {
      maxBytes: ATTACHMENTS_MAX_FILE_BYTES,
      allowedMimes: ALLOWED_MIMES,
    });
    if (!v.ok) {
      res.status(v.code === "TOO_LARGE" ? 413 : 415).json({
        code: v.code,
        detail: v.detail,
        fileIndex: index,
      });
      return;
    }
    batchBytes += v.sizeBytes;
    images.push({ base64: b64, mediaType: v.mimeType });
  }
  if (batchBytes > ATTACHMENTS_MAX_BATCH_BYTES) {
    throw new AppError("Забагато за раз, надішли частинами.", {
      status: 413,
      code: "BATCH_TOO_LARGE",
    });
  }

  const pre = await precheckAttachmentsQuota(userId);
  if (!pre.ok) {
    throw new AppError(pre.body.error, {
      status: pre.status,
      code: pre.body.code,
    });
  }

  const signal = abortOnClientClose(res);
  let text: string;
  let model: string;
  try {
    ({ text, model } = await callAttachmentsVision({
      images,
      today: today ?? null,
      userId,
      signal,
    }));
  } catch (err) {
    await refundAttachmentsPrecheck(pre.plan);
    throw err;
  }

  const parsed = extractJsonFromText(text);
  if (!isNonEmptyObject(parsed)) {
    await refundAttachmentsPrecheck(pre.plan);
    throw makeAiBadOutputError(res, "chat-attachments-recognize");
  }

  const recognized = orUnrecognized(
    normalizeRecognition(parsed, images.length),
    images.length,
  );
  const meters = new Set<AttachmentMeter>(
    recognized.map((r) => meterForKind(r.kind)),
  );
  const denied = await chargeAttachmentsQuota(pre.plan, meters);

  // Лише для записів, які людина побачить: вичерпане відро не коштує виклику.
  const served = recognized.filter((r) => !denied.has(meterForKind(r.kind)));
  await matchExercises(served.flatMap(exercisesOf), { userId, signal });

  const records = recognized.map((r, i) => {
    const meter = meterForKind(r.kind);
    if (denied.has(meter)) {
      return {
        ...r,
        id: `r${i}`,
        status: "quota_exceeded" as const,
        quotaCode: quotaCodeFor(meter),
        data: null,
        checks: [],
      };
    }
    return { ...r, id: `r${i}`, status: "ok" as const, checks: checksFor(r) };
  });

  logger.info({
    msg: "attachments_recognized",
    model,
    files: images.length,
    kinds: records.map((r) => r.kind),
    denied: [...denied],
  });

  res.status(200).json(AttachmentRecognizeResponseSchema.parse({ records }));
}
