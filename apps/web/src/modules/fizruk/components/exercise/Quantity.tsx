/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * `Quantity` — число з одиницею для сторінки вправи.
 *
 * Чому не `Measure`: той ставить одиницю в 0.72em і вузький нерозривний
 * пробіл. У підписі на 12px це ~8.6px і «70кг × 6повт.» злипається (аудит
 * 2026-11-29). Тут одиниця не менша за 12px у фактичних пікселях, а між
 * числом і одиницею звичайний нерозривний пробіл U+00A0.
 */
import { cn } from "@shared/lib/ui/cn";
import { fmt, fmtLoose } from "../../lib/numberFmt";

export interface QuantityProps {
  value: number;
  unit: string;
  fractionDigits?: number;
  className?: string;
}

export function Quantity({
  value,
  unit,
  fractionDigits,
  className,
}: QuantityProps) {
  return (
    <span className={cn("tabular-nums whitespace-nowrap", className)}>
      {fractionDigits === undefined
        ? fmtLoose(value)
        : fmt(value, fractionDigits)}
      {" "}
      <span className="text-[max(0.72em,12px)] font-normal">{unit}</span>
    </span>
  );
}
