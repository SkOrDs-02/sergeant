/**
 * Last validated: 2026-12-15
 * Status: Active
 *
 * Вирізання метаданих з PNG і WebP без canvas і без перекодування: пара до
 * `stripJpegExif`. Малий web-safe файл `compressImageFile` не перекодовує, і
 * до 2026-12-15 PNG та WebP ішли на сервер і далі AI-провайдеру як є, з
 * EXIF (GPS-координати кадру) і XMP.
 *
 * PNG: викидаються чанки `eXIf`, `tEXt`, `zTXt`, `iTXt` (XMP лежить в `iTXt`)
 * і `tIME`. Усі вони ancillary, тобто декодер без них показує ту саму
 * картинку; CRC решти чанків не зачіпається, бо чанки копіюються цілими.
 *
 * WebP: викидаються чанки `EXIF` і `XMP `, у заголовку `VP8X` гасяться їхні
 * прапорці, розмір у RIFF-заголовку перераховується.
 *
 * Поворот з EXIF тут не зберігається, на відміну від JPEG: скріншоти й
 * стікери його не мають, а камера телефона PNG і WebP не пише.
 *
 * `null` = нічого не змінено: не той формат, метаданих немає або структура
 * файлу бита (тоді колер лишає оригінал).
 */

import { readBytes } from "./stripJpegExif";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP: ReadonlySet<string> = new Set([
  "eXIf",
  "tEXt",
  "zTXt",
  "iTXt",
  "tIME",
]);
const WEBP_DROP: ReadonlySet<string> = new Set(["EXIF", "XMP "]);
/** Прапорці `VP8X`: біт 3 = EXIF, біт 2 = XMP. */
const VP8X_METADATA_FLAGS = 0x08 | 0x04;

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(
    bytes[at] ?? 0,
    bytes[at + 1] ?? 0,
    bytes[at + 2] ?? 0,
    bytes[at + 3] ?? 0,
  );
}

function u32be(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] ?? 0) * 0x1000000 +
      ((bytes[at + 1] ?? 0) << 16) +
      ((bytes[at + 2] ?? 0) << 8) +
      (bytes[at + 3] ?? 0)) >>>
    0
  );
}

function u32le(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at + 3] ?? 0) * 0x1000000 +
      ((bytes[at + 2] ?? 0) << 16) +
      ((bytes[at + 1] ?? 0) << 8) +
      (bytes[at] ?? 0)) >>>
    0
  );
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Байти PNG без чанків з метаданими або `null`. */
export function stripPngChunks(
  bytes: Uint8Array,
): Uint8Array<ArrayBuffer> | null {
  if (bytes.length < PNG_SIGNATURE.length + 12) return null;
  for (let k = 0; k < PNG_SIGNATURE.length; k++) {
    if (bytes[k] !== PNG_SIGNATURE[k]) return null;
  }
  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let stripped = false;
  let i = PNG_SIGNATURE.length;
  while (i < bytes.length) {
    if (i + 12 > bytes.length) return null;
    // Чанк: довжина (4) + тип (4) + дані + CRC (4).
    const end = i + 12 + u32be(bytes, i);
    if (end > bytes.length) return null;
    const type = fourcc(bytes, i + 4);
    if (PNG_DROP.has(type)) {
      stripped = true;
    } else {
      kept.push(bytes.subarray(i, end));
    }
    i = end;
    if (type === "IEND") break;
  }
  return stripped ? concat(kept) : null;
}

/** Байти WebP без чанків `EXIF` і `XMP ` або `null`. */
export function stripWebpChunks(
  bytes: Uint8Array,
): Uint8Array<ArrayBuffer> | null {
  if (
    bytes.length < 20 ||
    fourcc(bytes, 0) !== "RIFF" ||
    fourcc(bytes, 8) !== "WEBP"
  ) {
    return null;
  }
  // Розмір у заголовку рахує все після перших 8 байтів; хвіст за ним не наш.
  const riffEnd = Math.min(bytes.length, 8 + u32le(bytes, 4));
  const kept: Uint8Array[] = [];
  let stripped = false;
  let i = 12;
  while (i < riffEnd) {
    if (i + 8 > riffEnd) return null;
    const size = u32le(bytes, i + 4);
    // Дані чанка вирівняні до парної довжини.
    const end = i + 8 + size + (size & 1);
    if (end > riffEnd + 1) return null;
    const type = fourcc(bytes, i);
    if (WEBP_DROP.has(type)) {
      stripped = true;
    } else if (type === "VP8X" && size >= 1) {
      const chunk = bytes.slice(i, Math.min(end, riffEnd));
      chunk[8] = (chunk[8] ?? 0) & ~VP8X_METADATA_FLAGS;
      kept.push(chunk);
    } else {
      kept.push(bytes.subarray(i, Math.min(end, riffEnd)));
    }
    i = end;
  }
  if (!stripped) return null;
  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 12));
  const riffSize = 4 + body.length;
  header[4] = riffSize & 0xff;
  header[5] = (riffSize >> 8) & 0xff;
  header[6] = (riffSize >> 16) & 0xff;
  header[7] = riffSize >>> 24;
  return concat([header, body]);
}

/** PNG або WebP без метаданих, або `null` (інший формат, вирізати нічого). */
export async function stripPngWebpMetadata(file: File): Promise<File | null> {
  if (file.type !== "image/png" && file.type !== "image/webp") return null;
  const bytes = await readBytes(file);
  if (!bytes) return null;
  const out =
    file.type === "image/png" ? stripPngChunks(bytes) : stripWebpChunks(bytes);
  if (!out) return null;
  return new File([out], file.name || "photo", {
    type: file.type,
    lastModified: file.lastModified,
  });
}
