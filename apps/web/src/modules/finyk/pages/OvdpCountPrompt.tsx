/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядок у журналі ОВДП: повернення без кількості, яке не вдалося розпізнати,
 * не зменшує кількість облігацій. Просимо людину вказати, скільки продано
 * (ціле від 1 до наявної кількості на дату події) і дописуємо `count` у подію.
 */
import { useId, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import {
  isOvdpWithdrawalCountAmbiguous,
  ovdpLots,
  type AssetEvent,
  type ManualAsset as DomainAsset,
} from "@sergeant/finyk-domain/domain/assets";

const copy = finykOpsMessages.ovdp;

/** Скільки облігацій було на дату події (без самої події). */
export function ovdpAvailableOnEventDate(
  asset: DomainAsset,
  event: AssetEvent,
): number {
  const without = {
    ...asset,
    events: (asset.events ?? []).filter((x) => x.id !== event.id),
  };
  return ovdpLots(without, event.date).reduce((s, l) => s + l.count, 0);
}

/** Ціле від 1 до `max`; інакше `null`. */
export function parseOvdpSoldCount(raw: string, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= 1 && n <= max ? n : null;
}

export function OvdpCountPrompt({
  asset,
  event,
  onSave,
}: {
  asset: DomainAsset;
  event: AssetEvent;
  onSave: (count: number) => void;
}) {
  const inputId = useId();
  const [raw, setRaw] = useState("");
  const [touched, setTouched] = useState(false);
  if (asset.kind !== "ovdp" || !isOvdpWithdrawalCountAmbiguous(asset, event)) {
    return null;
  }
  const max = ovdpAvailableOnEventDate(asset, event);
  const parsed = parseOvdpSoldCount(raw, max);
  const invalid = touched && parsed === null;
  return (
    <div className="mt-1 space-y-1.5" role="group" aria-label={copy.needsCount}>
      <p className="text-style-caption text-text">{copy.needsCount}</p>
      <div className="flex items-end gap-2">
        <Input
          id={inputId}
          label={copy.countLabel}
          inputMode="numeric"
          value={raw}
          error={invalid}
          helperText={
            invalid ? copy.countInvalid.replace("{max}", String(max)) : ""
          }
          onChange={(e) => setRaw(e.target.value)}
          className="flex-1"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setTouched(true);
            if (parsed !== null) onSave(parsed);
          }}
        >
          {copy.countSave}
        </Button>
      </div>
    </div>
  );
}
