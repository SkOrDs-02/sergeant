/**
 * Status: Active
 *
 * Сирий JSON моделі → записи конверта без статусу квоти. Нічому з виводу
 * моделі не довіряємо: невалідне поле стає `null` або безпечним дефолтом,
 * а не причиною 500 (той самий принцип, що `normalizeVisionResult` чека й
 * `normalizePhotoResult` фото їжі, які тут і перевикористані).
 */
import {
  ATTACHMENT_KINDS,
  ATTACHMENTS_MAX_FILES,
  isWorkoutSetType,
  type AttachmentKind,
  type AttachmentRecord,
} from "@sergeant/shared";
import { normalizeVisionResult } from "../finyk/receipts/analyze.js";
import { normalizePhotoResult } from "../../lib/nutritionResponse.js";
import { EXERCISE_CATALOG_IDS } from "./exerciseCatalog.js";

const MAX_RECORDS = 20;
const LB_TO_KG = 0.45359237;

export type RecognizedRecord = Omit<
  AttachmentRecord,
  "id" | "status" | "quotaCode" | "checks"
>;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function arr(v: unknown, max: number): unknown[] {
  return Array.isArray(v) ? v.slice(0, max) : [];
}

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function int(v: unknown, min: number, max: number): number | null {
  const n = num(v, min, max);
  return n === null ? null : Math.round(n);
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function conf(v: unknown): number {
  return num(v, 0, 1) ?? 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function dayKey(v: unknown): string | null {
  const s = text(v, 10);
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const ok =
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3]) &&
    Number(m[1]) >= 2000 &&
    Number(m[1]) <= 2100;
  return ok ? s : null;
}

function clockTime(v: unknown): string | null {
  const s = text(v, 5);
  const m = s ? /^(\d{1,2}):(\d{2})$/.exec(s) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1]!.padStart(2, "0")}:${m[2]}`;
}

function catalogMatch(idRaw: unknown, confRaw: unknown) {
  const id = text(idRaw, 100);
  return id && EXERCISE_CATALOG_IDS.has(id)
    ? { catalogId: id, matchConfidence: conf(confRaw) }
    : { catalogId: null, matchConfidence: 0 };
}

function shownTotals(v: unknown, weightFactor: number) {
  if (!isObj(v)) return null;
  const tonnage = num(v["tonnage"], 0, 10_000_000);
  const out = {
    tonnageKg: tonnage === null ? null : round2(tonnage * weightFactor),
    reps: int(v["reps"], 0, 100_000),
    sets: int(v["sets"], 0, 10_000),
  };
  return out.tonnageKg === null && out.reps === null && out.sets === null
    ? null
    : out;
}

/**
 * `files` це файли запису: номер файлу підходу мусить бути серед них, а коли
 * файл у записі один, підхід без номера стоїть саме на ньому.
 */
export function normalizeWorkout(raw: unknown, files: readonly number[]) {
  const fileOf = (v: unknown): number | null => {
    const f = int(v, 0, ATTACHMENTS_MAX_FILES - 1);
    if (f !== null && files.includes(f)) return f;
    return files.length === 1 ? (files[0] ?? null) : null;
  };
  const o = isObj(raw) ? raw : {};
  const factor = o["unit"] === "lb" ? LB_TO_KG : 1;
  const exercises = arr(o["exercises"], 40)
    .filter(isObj)
    .map((e) => {
      const sets = arr(e["sets"], 60)
        .filter(isObj)
        .map((s) => {
          const w = num(s["weight"], 0, 4000);
          return {
            weight: w === null ? null : Math.min(2000, round2(w * factor)),
            reps: int(s["reps"], 0, 1000),
            durationSec: int(s["durationSec"], 0, 86_400),
            distanceM: num(s["distanceM"], 0, 1_000_000),
            setType: isWorkoutSetType(s["setType"]) ? s["setType"] : null,
            rpe: num(s["rpe"], 1, 10),
            file: fileOf(s["file"]),
          };
        });
      return {
        nameSource: text(e["nameSource"], 200) ?? "Вправа",
        ...catalogMatch(e["catalogId"], e["matchConfidence"]),
        sets,
        shownTotals: shownTotals(e["shownTotals"], factor),
      };
    });
  return {
    date: dayKey(o["date"]),
    startTime: clockTime(o["startTime"]),
    durationSec: int(o["durationSec"], 0, 86_400),
    exercises,
    shownTotals: shownTotals(o["shownTotals"], factor),
  };
}

/** Повтори плану рядком: «8-12», «до відмови»; число 10 стає "10". */
function planReps(v: unknown): string | null {
  if (typeof v === "number") {
    const n = int(v, 0, 1000);
    return n === null ? null : String(n);
  }
  return text(v, 40);
}

export function normalizeTrainingPlan(raw: unknown) {
  const o = isObj(raw) ? raw : {};
  return {
    title: text(o["title"], 200),
    days: arr(o["days"], 14)
      .filter(isObj)
      .map((d, i) => ({
        label: text(d["label"], 200) ?? `День ${i + 1}`,
        exercises: arr(d["exercises"], 40)
          .filter(isObj)
          .map((e) => ({
            nameSource: text(e["nameSource"], 200) ?? "Вправа",
            ...catalogMatch(e["catalogId"], e["matchConfidence"]),
            sets: int(e["sets"], 0, 100),
            reps: planReps(e["reps"]),
            weight: num(e["weight"], 0, 2000),
            notes: text(e["notes"], 200),
          })),
      })),
  };
}

export function normalizeMealPlan(raw: unknown) {
  const o = isObj(raw) ? raw : {};
  return {
    title: text(o["title"], 200),
    days: arr(o["days"], 14)
      .filter(isObj)
      .map((d, i) => ({
        label: text(d["label"], 200) ?? `День ${i + 1}`,
        meals: arr(d["meals"], 20)
          .filter(isObj)
          .map((m) => ({
            name: text(m["name"], 200) ?? "Прийом їжі",
            time: text(m["time"], 20),
            kcal: num(m["kcal"], 0, 20_000),
            notes: text(m["notes"], 200),
          })),
      })),
  };
}

function normalizeData(kind: AttachmentKind, raw: unknown, files: number[]) {
  switch (kind) {
    case "workout":
      return normalizeWorkout(raw, files);
    case "receipt":
      return normalizeVisionResult(raw);
    case "meal":
      return normalizePhotoResult(raw);
    case "training_plan":
      return normalizeTrainingPlan(raw);
    case "meal_plan":
      return normalizeMealPlan(raw);
    case "other":
      return {
        description:
          text(isObj(raw) ? raw["description"] : null, 4000) ?? "Без опису",
      };
  }
}

const KIND_SET: ReadonlySet<string> = new Set(ATTACHMENT_KINDS);

/**
 * `fileCount` обмежує індекси файлів: модель інколи посилається на файл,
 * якого в пачці немає. Запис невідомого типу відкидається.
 */
export function normalizeRecognition(
  raw: unknown,
  fileCount: number,
): RecognizedRecord[] {
  const records = isObj(raw) ? arr(raw["records"], MAX_RECORDS) : [];
  const maxIndex = Math.min(fileCount, ATTACHMENTS_MAX_FILES) - 1;
  const out: RecognizedRecord[] = [];
  for (const r of records) {
    if (!isObj(r) || typeof r["kind"] !== "string") continue;
    if (!KIND_SET.has(r["kind"])) continue;
    const kind = r["kind"] as AttachmentKind;
    const files = [
      ...new Set(
        arr(r["files"], ATTACHMENTS_MAX_FILES)
          .map((f) => int(f, 0, maxIndex))
          .filter((f): f is number => f !== null),
      ),
    ].sort((a, b) => a - b);
    out.push({
      kind,
      sourceApp: text(r["sourceApp"], 60),
      files,
      confidence: conf(r["confidence"]),
      data: normalizeData(kind, r["data"], files),
    } as RecognizedRecord);
  }
  return out;
}
