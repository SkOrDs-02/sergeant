/**
 * Status: Active
 *
 * Ставить розминку й RPE підходам GymUp за кольором смужок на ОРИГІНАЛІ
 * скріна, до стиснення (рішення власника 2026-12-13, спека
 * `docs/work/specs/hubchat-attachments.md` § Тренування). Модель каже лише,
 * на якому файлі стоїть підхід; підходи файлу зіставляються зі смужками за
 * порядком згори донизу. Не зійшлась кількість або колір не прочитався:
 * важкість цих підходів порожня, і картка просить поставити її руками.
 */
import type { AttachmentRecord } from "@sergeant/shared";
import {
  SET_BARS_ZONE,
  readSetColorBars,
  type PixelSource,
  type SetBarMark,
} from "./setColorBars";

export type DecodeBarZone = (file: File) => Promise<PixelSource | null>;

/** Лише ліва смуга скріна на повну висоту: решта пікселів не потрібна. */
export const decodeBarZone: DecodeBarZone = async (file) => {
  if (typeof createImageBitmap !== "function") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const zoneW = Math.max(1, Math.ceil(bitmap.width * SET_BARS_ZONE));
    const canvas = document.createElement("canvas");
    canvas.width = zoneW;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(
      bitmap,
      0,
      0,
      zoneW,
      bitmap.height,
      0,
      0,
      zoneW,
      bitmap.height,
    );
    const data = ctx.getImageData(0, 0, zoneW, bitmap.height).data;
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height, data: widen(data, zoneW, width, height) };
  } catch {
    return null;
  }
};

/**
 * Зчитувач міряє позиції в частках ПОВНОЇ ширини скріна, тож вузьку зону
 * кладемо в буфер повної ширини; праворуч від зони нулі (фон).
 */
function widen(
  zone: Uint8ClampedArray,
  zoneW: number,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    out.set(zone.subarray(y * zoneW * 4, (y + 1) * zoneW * 4), y * width * 4);
  }
  return out;
}

export function isGymUp(record: AttachmentRecord): boolean {
  return record.kind === "workout" && /gym\s*up/i.test(record.sourceApp ?? "");
}

export interface ColorBarsResult {
  record: AttachmentRecord;
  /** Хоч одному підходу важкість не поставлено. */
  effortUnread: boolean;
}

export async function applySetColorBars(
  record: AttachmentRecord,
  files: readonly File[],
  decode: DecodeBarZone = decodeBarZone,
): Promise<ColorBarsResult> {
  if (record.kind !== "workout" || !record.data || !isGymUp(record)) {
    return { record, effortUnread: false };
  }
  const sets = record.data.exercises.flatMap((e) => e.sets);
  const byFile = new Map<number, number>();
  for (const s of sets) {
    if (s.file != null) byFile.set(s.file, (byFile.get(s.file) ?? 0) + 1);
  }
  const marksByFile = new Map<number, SetBarMark[]>();
  for (const [fileIndex, count] of byFile) {
    const file = files[fileIndex];
    const img = file ? await decode(file) : null;
    const marks = img ? readSetColorBars(img) : null;
    if (marks && marks.length === count) marksByFile.set(fileIndex, marks);
  }
  let effortUnread = false;
  const cursor = new Map<number, number>();
  const exercises = record.data.exercises.map((e) => ({
    ...e,
    sets: e.sets.map((s) => {
      const marks = s.file == null ? undefined : marksByFile.get(s.file);
      if (!marks || s.file == null) {
        effortUnread = true;
        return { ...s, setType: null, rpe: null };
      }
      const i = cursor.get(s.file) ?? 0;
      cursor.set(s.file, i + 1);
      const mark = marks[i];
      return { ...s, setType: mark?.setType ?? null, rpe: mark?.rpe ?? null };
    }),
  }));
  return {
    record: { ...record, data: { ...record.data, exercises } },
    effortUnread,
  };
}
