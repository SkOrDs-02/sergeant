/**
 * Status: Active
 *
 * Підготовка файлів вкладень чату до `POST /api/chat/attachments/recognize`
 * (спека `docs/work/specs/hubchat-attachments.md` § Розміри й формати,
 * § Історія чату). Ліміти ті самі, що перевіряє сервер: клієнт ловить їх
 * раніше, щоб нічого не відправляти даремно.
 */
import {
  ATTACHMENT_MIME_TYPES,
  type AttachmentTableFormat,
  ATTACHMENT_PDF_MIME,
  ATTACHMENTS_MAX_BATCH_BYTES,
  ATTACHMENTS_MAX_FILE_BYTES,
  ATTACHMENTS_MAX_FILES,
  ATTACHMENTS_MAX_PDF_PAGES,
  countPdfPages,
  type PdfInflate,
} from "@sergeant/shared";
import { compressImageFile } from "@shared/lib/media/compressImage";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";

type AttachmentMime = (typeof ATTACHMENT_MIME_TYPES)[number];

/** Мініатюра в історії: 160 px по довшій стороні, JPEG 0.6 (замір у спеці). */
export const THUMB_MAX_SIDE_PX = 160;
export const THUMB_JPEG_QUALITY = 0.6;

/**
 * Формати, які приймає скріпка. HEIC/HEIF теж: `compressImageFile`
 * перекодовує їх у JPEG до відправки. PDF іде як є (PR-5). Таблиці CSV і
 * XLSX ідуть окремим ендпоінтом (крок 5c).
 */
export const ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.pdf,.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function isPdfFile(file: Blob): boolean {
  if (file.type === ATTACHMENT_PDF_MIME) return true;
  // Файловий менеджер іноді передає PDF як звичайний двійковий файл.
  return (
    (file.type === "" || file.type === "application/octet-stream") &&
    (file as File).name?.toLowerCase().endsWith(".pdf") === true
  );
}

/**
 * Формат таблиці за розширенням, інакше за типом. Windows часто віддає
 * CSV як `application/vnd.ms-excel`, а телефон як порожній тип, тож
 * розширення важить більше.
 */
export function tableFormatOf(file: Blob): AttachmentTableFormat | null {
  const name = (file as File).name?.toLowerCase() ?? "";
  if (name.endsWith(".csv")) return "csv";
  if (name.endsWith(".xlsx")) return "xlsx";
  if (file.type === "text/csv") return "csv";
  if (file.type === XLSX_MIME) return "xlsx";
  return null;
}

/** Таблиця до `POST /api/chat/attachments/table`: розмір і base64. */
export async function prepareTableFile(
  file: File,
): Promise<{ format: AttachmentTableFormat; data_base64: string }> {
  const format = tableFormatOf(file);
  if (!format) throw new AttachmentPrepError(COPY.notImage);
  if (file.size > ATTACHMENTS_MAX_FILE_BYTES) {
    throw new AttachmentPrepError(COPY.tableTooBig);
  }
  return { format, data_base64: await fileToBase64(file) };
}

/** FlateDecode у браузері: `DecompressionStream` (zlib-обгортка = "deflate"). */
const browserInflate: PdfInflate = async (data) => {
  if (typeof DecompressionStream !== "function") return null;
  try {
    const body = new Response(data as BodyInit).body;
    if (!body) return null;
    const stream = body.pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
};

/** Сторінки PDF рахуються до відправки, тим самим лічильником, що й сервер. */
async function checkPdf(file: Blob): Promise<void> {
  const pages = await countPdfPages(
    new Uint8Array(await file.arrayBuffer()),
    browserInflate,
  );
  if (pages === null) throw new AttachmentPrepError(COPY.pdfUnreadable);
  if (pages > ATTACHMENTS_MAX_PDF_PAGES) {
    throw new AttachmentPrepError(COPY.pdfTooManyPages);
  }
}

const SERVER_MIMES: ReadonlySet<string> = new Set(ATTACHMENT_MIME_TYPES);

export class AttachmentPrepError extends Error {}

/** Додає вибрані файли до вже доданих; помилка не змінює вибір. */
export function addAttachmentFiles(
  current: readonly File[],
  added: readonly File[],
): { files: File[]; error: string | null } {
  if (
    added.some(
      (f) => !/^image\//.test(f.type) && !isPdfFile(f) && !tableFormatOf(f),
    )
  ) {
    return { files: [...current], error: COPY.notImage };
  }
  if (current.length + added.length > ATTACHMENTS_MAX_FILES) {
    return { files: [...current], error: COPY.tooMany };
  }
  return { files: [...current, ...added], error: null };
}

export interface PreparedAttachments {
  files: Array<{ mime_type: AttachmentMime; data_base64: string }>;
}

/**
 * Стискає кожну картинку (2048 px, JPEG 0.85, без EXIF) і перевіряє ліміти
 * після стиснення: телефонне фото до нього часто важче за 5 МБ. PDF не
 * стискається; у нього перевіряються розмір і кількість сторінок.
 */
export async function prepareAttachmentFiles(
  files: readonly File[],
): Promise<PreparedAttachments> {
  const out: PreparedAttachments["files"] = [];
  let total = 0;
  for (const file of files) {
    const pdf = isPdfFile(file);
    const ready = pdf
      ? file
      : ((await compressImageFile(file).catch(() => null)) ?? file);
    const mime = pdf ? ATTACHMENT_PDF_MIME : ready.type;
    if (!SERVER_MIMES.has(mime)) throw new AttachmentPrepError(COPY.notImage);
    if (ready.size > ATTACHMENTS_MAX_FILE_BYTES) {
      throw new AttachmentPrepError(COPY.tooBig);
    }
    if (pdf) await checkPdf(ready);
    total += ready.size;
    if (total > ATTACHMENTS_MAX_BATCH_BYTES) {
      throw new AttachmentPrepError(COPY.batchTooBig);
    }
    out.push({
      mime_type: mime as AttachmentMime,
      data_base64: await fileToBase64(ready),
    });
  }
  return { files: out };
}

export async function fileToBase64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Мініатюра як data URL для історії чату. `null`, коли браузер не вміє
 * декодувати файл або canvas недоступний (jsdom): повідомлення тоді
 * показує плашку без картинки.
 */
export async function makeThumbnail(file: File): Promise<string | null> {
  if (
    isPdfFile(file) ||
    tableFormatOf(file) ||
    typeof document === "undefined" ||
    typeof createImageBitmap !== "function"
  ) {
    return null;
  }
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(
        1,
        THUMB_MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height, 1),
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", THUMB_JPEG_QUALITY);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
