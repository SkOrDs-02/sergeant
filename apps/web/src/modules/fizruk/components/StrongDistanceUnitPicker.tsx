import { useId } from "react";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { fizrukStrongDistanceMessages as copy } from "@shared/i18n/uk.fizrukStrongDistance";
import { CHOICE_EDGE_CLASS } from "../lib/choiceEdge";
import { formatDistanceHuman } from "../lib/measureFormat";
import { fmtLoose } from "../lib/numberFmt";
import {
  strongDistanceToMeters,
  type StrongDistanceUnit,
} from "../lib/strongDistanceUnit";

const UNITS: readonly StrongDistanceUnit[] = ["km", "mi", "m"];

/**
 * Вибір одиниці колонки `Distance` у Strong CSV (FULL-20261129-FIZRUK-15).
 * Показується лише тоді, коли у файлі є ненульові дистанції; прев'ю двох
 * перших різних значень показує, що саме запишеться при цьому виборі.
 */
export function StrongDistanceUnitPicker({
  samples,
  value,
  onChange,
}: {
  readonly samples: readonly number[];
  readonly value: StrongDistanceUnit;
  readonly onChange: (unit: StrongDistanceUnit) => void;
}) {
  const legendId = useId();
  const preview = [...new Set(samples)].slice(0, 2);
  return (
    <div className="space-y-2">
      <span id={legendId} className="block text-style-label text-text">
        {copy.legend}
      </span>
      <p className="text-style-caption text-subtle">{copy.hint}</p>
      <ChoiceGroup<StrongDistanceUnit>
        className={`grid grid-cols-3 sm:max-w-sm ${CHOICE_EDGE_CLASS}`}
        ariaLabelledBy={legendId}
        items={UNITS.map((unit) => ({
          value: unit,
          label: copy.units[unit],
        }))}
        value={value}
        onChange={onChange}
      />
      <ul className="space-y-1 text-style-caption text-text" aria-live="polite">
        {preview.map((raw) => (
          <li key={raw} className="tabular-nums">
            {`${fmtLoose(raw, 3)} → ${formatDistanceHuman(
              strongDistanceToMeters(raw, value),
            )}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
