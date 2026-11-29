/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { Button } from "@shared/components/ui/Button";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { fmtLoose } from "../../lib/numberFmt";
import { MAX_REPS, MAX_WEIGHT_KG } from "../../lib/numericBounds";
import { kilogramsPhrase, sessionExtraCopy } from "../../lib/sessionExtraCopy";

export interface SetSteppersProps {
  setNumber: number;
  /** Вага, від якої рахується крок (значення рядка або «було»). */
  weightKg: number;
  reps: number;
  /** Крок ваги вправи (`weightStepKg`) — той самий, що в підказці підходу. */
  stepKg: number;
  /** Нове значення ваги / повторів; рядок сам вирішує, що ще записати. */
  onStepWeight: (weightKg: number) => void;
  onStepReps: (reps: number) => void;
}

/** Без хвостів float (`82.5 + 2.5`) і в межах `[0, max]`. */
export function stepValue(current: number, delta: number, max: number) {
  const next = Math.round((current + delta) * 100) / 100;
  return Math.min(max, Math.max(0, next));
}

const STEP_BTN = "min-w-[44px] flex-1 px-0 tabular-nums";

/**
 * Компактна панель кроків під активним рядком підходу: вага ∓крок, ∓2 кроки
 * і повтори ∓1 одним тапом, без клавіатури. Кнопки не забирають фокус із
 * поля (`keepFieldFocusProps`): відкрита клавіатура лишається відкритою,
 * закрита не відкривається. Шість цілей по 44 px влазять у 304 px (екран
 * 360 px мінус поля сторінки й картки).
 */
export function SetSteppers({
  setNumber,
  weightKg,
  reps,
  stepKg,
  onStepWeight,
  onStepReps,
}: SetSteppersProps) {
  const c = sessionExtraCopy.steppers;
  const weightDeltas = [-2 * stepKg, -stepKg, stepKg, 2 * stepKg];

  return (
    <div
      role="group"
      aria-label={`${c.groupAria} ${setNumber}`}
      data-set-steppers
      className="flex items-center gap-3 pb-1 pt-1"
    >
      <div
        role="group"
        aria-label={c.weightGroupAria}
        className="flex flex-[4] gap-1"
      >
        {weightDeltas.map((d) => {
          const abs = Math.abs(d);
          const atEdge = d < 0 ? weightKg <= 0 : weightKg >= MAX_WEIGHT_KG;
          return (
            <Button
              key={d}
              type="button"
              variant="outline"
              tone="neutral"
              size="md"
              className={STEP_BTN}
              disabled={atEdge}
              aria-label={`${d > 0 ? c.add : c.sub} ${kilogramsPhrase(abs)}`}
              onClick={() =>
                onStepWeight(stepValue(weightKg, d, MAX_WEIGHT_KG))
              }
              {...keepFieldFocusProps}
            >
              {d > 0 ? "+" : "−"}
              {fmtLoose(abs)}
            </Button>
          );
        })}
      </div>
      <div
        role="group"
        aria-label={c.repsGroupAria}
        className="flex flex-[2] gap-1"
      >
        {[-1, 1].map((d) => (
          <Button
            key={d}
            type="button"
            variant="outline"
            tone="neutral"
            size="md"
            className={STEP_BTN}
            disabled={d < 0 ? reps <= 0 : reps >= MAX_REPS}
            aria-label={d > 0 ? c.addReps : c.subReps}
            onClick={() => onStepReps(stepValue(reps, d, MAX_REPS))}
            {...keepFieldFocusProps}
          >
            {d > 0 ? "+1" : "−1"}
          </Button>
        ))}
      </div>
    </div>
  );
}
