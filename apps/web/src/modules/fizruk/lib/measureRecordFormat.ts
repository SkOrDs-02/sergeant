/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Значення рекордів не-силових вправ для людини: один формат і для рядка
 * PR-борду, і для картки на сторінці вправи.
 */
import type { MeasureRecord } from "@sergeant/fizruk-domain/domain";
import { formatClockMinSec, formatDistanceHuman } from "./measureFormat";
import { fmt } from "./numberFmt";
import { formatPaceMinKm } from "./paceFormat";
import { messages } from "@shared/i18n/uk";

/** «45 с» до хвилини, далі «45:00» (хв:с). */
export function formatRecordTime(sec: number): string {
  return sec < 60 ? `${Math.round(sec)}\u202Fс` : formatClockMinSec(sec);
}

/** Темп с/км → «5:30 /км». */
export function formatRecordPace(secPerKm: number): string {
  return `${formatPaceMinKm(secPerKm / 60)}\u202F${messages.fizruk.records.paceUnit}`;
}

/** Головне число рекорду: «45:00», «8,2 км», «25 повт.». */
export function formatRecordValue(rec: MeasureRecord): string {
  if (rec.dimension === "time") return formatRecordTime(rec.value);
  if (rec.dimension === "distance") return formatDistanceHuman(rec.value);
  return `${fmt(rec.value)}\u202F${messages.fizruk.records.repsUnit}`;
}

/** Підпис «що рекорд» для правого краю рядка борду. */
export function recordCaption(rec: MeasureRecord): string {
  if (rec.dimension === "time") return messages.fizruk.records.captionTime;
  if (rec.dimension === "distance")
    return messages.fizruk.records.captionDistance;
  return messages.fizruk.records.captionReps;
}
