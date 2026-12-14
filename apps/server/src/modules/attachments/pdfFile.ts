/**
 * Status: Active
 *
 * Перевірка PDF-вкладення до квоти й виклику моделі (спека
 * `docs/work/specs/hubchat-attachments.md` § PR-5): до 5 МБ і до 10
 * сторінок. Сторінки рахує той самий `countPdfPages`, що й клієнт; PDF, у
 * якому їх порахувати не вдалося (зашифрований, битий), моделі не йде.
 */
import { inflate as inflateCb } from "node:zlib";
import { promisify } from "node:util";
import {
  ATTACHMENTS_MAX_FILE_BYTES,
  ATTACHMENTS_MAX_PDF_PAGES,
  countPdfPages,
  PDF_MAX_INFLATED_TOTAL,
  isPdfBytes,
  type PdfInflate,
} from "@sergeant/shared";

const inflateAsync = promisify(inflateCb);

/**
 * Асинхронний zlib не тримає event loop на великому потоці. Стеля одного
 * потоку тут, сумарну по файлу (`PDF_MAX_INFLATED_TOTAL`) веде
 * `countPdfPages`.
 */
const inflate: PdfInflate = async (data) => {
  try {
    return new Uint8Array(
      await inflateAsync(data, { maxOutputLength: PDF_MAX_INFLATED_TOTAL }),
    );
  } catch {
    return null;
  }
};

export type PdfCheck =
  | { ok: true; sizeBytes: number; pages: number }
  | {
      ok: false;
      status: 400 | 413 | 415;
      code:
        | "INVALID_BASE64"
        | "TOO_LARGE"
        | "MAGIC_MISMATCH"
        | "PDF_UNREADABLE"
        | "PDF_TOO_MANY_PAGES";
      /** Текст для людини, українською (`error` у тілі відповіді). */
      message: string;
    };

export async function validatePdfBase64(input: string): Promise<PdfCheck> {
  if (!/^[A-Za-z0-9+/=\s]*$/.test(input)) {
    return {
      ok: false,
      status: 415,
      code: "INVALID_BASE64",
      message: "Файл пошкоджений: PDF не вдалося прочитати.",
    };
  }
  const buf = Buffer.from(input, "base64");
  if (buf.length > ATTACHMENTS_MAX_FILE_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "TOO_LARGE",
      message: "PDF завеликий: до 5 МБ.",
    };
  }
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  if (!isPdfBytes(bytes)) {
    return {
      ok: false,
      status: 415,
      code: "MAGIC_MISMATCH",
      message: "Файл не схожий на PDF.",
    };
  }
  const pages = await countPdfPages(bytes, inflate);
  if (pages === null) {
    return {
      ok: false,
      status: 400,
      code: "PDF_UNREADABLE",
      message:
        "Не вдалося прочитати PDF. Якщо він захищений паролем, зніми захист.",
    };
  }
  if (pages > ATTACHMENTS_MAX_PDF_PAGES) {
    return {
      ok: false,
      status: 400,
      code: "PDF_TOO_MANY_PAGES",
      message: `PDF задовгий: ${pages} сторінок, можна до ${ATTACHMENTS_MAX_PDF_PAGES}.`,
    };
  }
  return { ok: true, sizeBytes: buf.length, pages };
}
