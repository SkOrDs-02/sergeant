/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useState } from "react";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { cn } from "@shared/lib/ui/cn";
import { fmtLoose } from "../lib/numberFmt";
import { Quantity } from "./exercise/Quantity";
import { Card } from "@shared/components/ui/Card";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import {
  buildLoadCalculatorZones,
  type LoadCalculatorZone,
} from "@sergeant/fizruk-domain";

/** Палітра tone→класи для карток зон; сітку відсотків і округлення дає домен. */
const TONE_CLASSES: Record<
  LoadCalculatorZone["tone"],
  { color: string; bgColor: string; borderColor: string }
> = {
  strength: {
    color: "text-danger-strong dark:text-danger",
    bgColor: "bg-danger/10",
    borderColor: "border-danger/20",
  },
  hypertrophy: {
    color: "text-text",
    bgColor: "bg-panelHi",
    borderColor: "border-line",
  },
  endurance: {
    color: "text-text",
    bgColor: "bg-panelHi",
    borderColor: "border-line",
  },
};

/**
 * `reduced` — калькулятор рахує від ЗНИЖЕНОГО орієнтира, а не від піка
 * (канон `fizruk.md` §6, `oneRmAging.ts`). Підпис каже це й у згорнутому
 * рядку: інакше менше число читається як баг, а не як обережність.
 */
export function LoadCalculator({
  oneRM,
  reduced = false,
}: {
  oneRM: number;
  reduced?: boolean;
}) {
  const t = messages.fizruk.oneRmAging;
  const [open, setOpen] = useState(false);
  const zones = buildLoadCalculatorZones(oneRM);
  if (zones.length === 0) return null;

  return (
    <Card>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-11 w-full items-center gap-3 rounded-lg text-left focus-ring"
      >
        <span className="min-w-0 flex-1">
          <SectionHeading as="span" size="lg" variant="text" className="block">
            Калькулятор навантаження
          </SectionHeading>
          <span className="block text-style-caption text-muted">
            {reduced ? t.calculatorFromReference : t.calculatorFromPeak}{" "}
            <Quantity value={oneRM} unit={t.kgUnit} />
          </span>
        </span>
        <MorphChevron open={open} className="shrink-0 text-muted" />
      </button>
      <div hidden={!open} className="pt-3">
        <div className="space-y-3">
          {zones.map((zone) => (
            <div
              key={zone.tone}
              className={cn(
                "rounded-panel border p-3",
                TONE_CLASSES[zone.tone].bgColor,
                TONE_CLASSES[zone.tone].borderColor,
              )}
            >
              <div className="flex items-center justify-between mb-2">
                <span
                  className={cn(
                    "text-style-caption",
                    TONE_CLASSES[zone.tone].color,
                  )}
                >
                  {zone.goal}
                </span>
                <span className="text-style-caption text-muted">
                  {zone.desc}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {zone.entries.map((entry) => (
                  <div
                    key={entry.percent}
                    // Білий осередок на тонованій зоні: сама заливка дає
                    // S 1.10-1.14 (flat/weak), тож відмінність несе контур
                    // `border-line` (як картки в плані дня). Межа додає 1px з
                    // кожного боку, тому `py-[5px]` замість `py-1.5` тримає
                    // висоту осередка (і зон) тією самою.
                    className="text-center bg-panel border border-line rounded-panel py-[5px] px-1"
                  >
                    <div className="text-style-caption text-muted leading-none mb-0.5">
                      {entry.percent}%
                    </div>
                    <div className="text-style-label text-text tabular-nums leading-tight">
                      {/* Сирий `${kg}` друкував «92.5» англійською крапкою поруч із
                        «102,5 кг» у сусідньому блоці (QA 2026-08-23). */}
                      {entry.kg > 0 ? fmtLoose(entry.kg) : "—"}
                    </div>
                    <div className="text-style-caption text-muted leading-none">
                      кг
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="text-style-caption text-muted mt-2 text-center">
          Ваги округлені до найближчих 2,5{"\u202F"}кг
        </p>
      </div>
    </Card>
  );
}
