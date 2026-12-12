import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractMeasurementSnapshots,
  peekFizrukDualWriteState,
} from "../../../../modules/fizruk/lib/fizrukDualWriteState";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import type { MeasurementEntry } from "@sergeant/fizruk-domain";
import { recordBodyWeight } from "../../../profile/recordBodyWeight";
import type { LogMeasurementAction, ChatActionResult } from "../types";
import {
  measurementLabelValue,
  measurementRangeMessage,
} from "./measurementValidation";

export function logMeasurement(action: LogMeasurementAction): ChatActionResult {
  const input = action.input || {};
  const keyMap: Record<string, string> = {
    weight_kg: "weightKg",
    body_fat_pct: "bodyFatPct",
    neck_cm: "neckCm",
    chest_cm: "chestCm",
    waist_cm: "waistCm",
    hips_cm: "hipsCm",
    bicep_l_cm: "bicepLCm",
    bicep_r_cm: "bicepRCm",
    forearm_l_cm: "forearmLCm",
    forearm_r_cm: "forearmRCm",
    thigh_l_cm: "thighLCm",
    thigh_r_cm: "thighRCm",
    calf_l_cm: "calfLCm",
    calf_r_cm: "calfRCm",
  };
  const entry: MeasurementEntry = {
    id: `m_${Date.now().toString(36)}_${crypto.randomUUID()}`,
    at: new Date().toISOString(),
  };
  const changed: string[] = [];
  for (const [src, dst] of Object.entries(keyMap)) {
    const v = input[src];
    if (v != null && v !== "") {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        // Канонічні межі (ADR-0080 для ваги; решта полів — `MEASUREMENT_BOUNDS`):
        // сервер реджектить УВЕСЬ рядок заміру на `invalid_${column}`, тож
        // без цього клієнт мовчки писав запис, що назавжди застрягав
        // несинхронізованим. Усе валідується ДО запису.
        const outOfRange = measurementRangeMessage(dst, n);
        if (outOfRange) return outOfRange;
        entry[dst] = n;
        changed.push(measurementLabelValue(dst, n) ?? String(n));
      }
    }
  }
  if (changed.length === 0) return "Немає жодного валідного поля для заміру.";
  // AI-CONTEXT: `fizruk_measurements_v1` is tombstoned (#057f-tombstone) — the
  // module reads from the SQLite warm-cache, not LS. Mirror through the same
  // dual-write pipeline as `useMeasurements` so the entry is visible in the UI
  // and synced cross-device. A raw `lsSet` here would write a key nobody reads.
  const cache = getCachedFizrukSqliteState();
  const existing = cache.refreshedAt === null ? [] : cache.measurements;
  const next: MeasurementEntry[] = [entry, ...existing];
  const prevDualWrite =
    peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  triggerFizrukDualWrite(prevDualWrite, {
    ...prevDualWrite,
    measurements: extractMeasurementSnapshots(next),
  });
  // W1-WEIGHT-SOT стадія 2: `log_measurement` з `weight_kg` не дзеркалив
  // нікуди, тому AI-тул мовчки не оновлював КБЖВ-цілі. Той самий funnel,
  // що й у решти чотирьох писачів ваги.
  if (typeof entry["weightKg"] === "number") {
    recordBodyWeight({ weightKg: entry["weightKg"], at: entry.at });
  }
  return `Заміри записано: ${changed.join(", ")}.`;
}
