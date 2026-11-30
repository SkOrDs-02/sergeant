/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { Button } from "@shared/components/ui/Button";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { messages } from "@shared/i18n/uk";
import { fmtLoose } from "../../lib/numberFmt";
import { MAX_REPS, MAX_WEIGHT_KG } from "../../lib/numericBounds";
import { kilogramsPhrase } from "../../lib/kilogramsPhrase";

export interface SetSteppersProps {
  setNumber: number;
  /** Вага, від якої рахується крок (значення рядка або «було»). */
  weightKg: number;
  reps: number;
  /** Вправа «лише повтори» (власна вага): без кроків ваги. */
  showWeight?: boolean | undefined;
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

// Фіксована ширина: група 4×44 + 3×4 = 188 px, повтори 2×44 + 4 = 92 px.
// Розмір у px, не в rem: на мобільному `html` має 15px (`styles/mobile.css`),
// тож `w-11 h-11` давали 41px, а активну кнопку до 44 дотягувала глобальна
// сітка `min-*: 44px`, яка на `:disabled` не діє. Вимкнена була меншою.
const STEP_BTN =
  "h-[44px] w-[44px] min-h-[44px] min-w-[44px] shrink-0 px-0 tabular-nums";

/** Підпис групи над кнопками: з шести кнопок інакше не видно межі кг/повт. */
function GroupCaption({ children }: { children: string }) {
  return (
    <span aria-hidden className="text-style-caption text-subtle">
      {children}
    </span>
  );
}

/**
 * Компактна панель кроків під активним рядком підходу: вага ∓крок, ∓2 кроки
 * і повтори ∓1 одним тапом, без клавіатури. Кнопки не забирають фокус із
 * поля (`keepFieldFocusProps`): відкрита клавіатура лишається відкритою,
 * закрита не відкривається.
 *
 * Ширина: група ваги 188 px + проміжок 12 + повтори 92 = 292 px. Контейнер
 * на екрані 360 px — 304 px (мінус поля сторінки й картки): один ряд. На
 * 320 px — 264 px: `flex-wrap` переносить повтори другим рядом, кожна
 * група (≤188 px) влазить.
 */
export function SetSteppers({
  setNumber,
  weightKg,
  reps,
  showWeight = true,
  stepKg,
  onStepWeight,
  onStepReps,
}: SetSteppersProps) {
  const c = messages.fizruk.sessionExtra.steppers;
  const ss = messages.fizruk.session;
  const weightDeltas = [-2 * stepKg, -stepKg, stepKg, 2 * stepKg];

  return (
    <div
      role="group"
      aria-label={`${c.groupAria} ${setNumber}`}
      data-set-steppers
      className="flex flex-wrap items-end gap-x-3 gap-y-2 pb-1 pt-1"
    >
      {showWeight ? (
        <div
          role="group"
          aria-label={c.weightGroupAria}
          className="flex shrink-0 flex-col gap-0.5"
        >
          <GroupCaption>{ss.columnKg}</GroupCaption>
          <div className="flex gap-1">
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
        </div>
      ) : null}
      <div
        role="group"
        aria-label={c.repsGroupAria}
        className="flex shrink-0 flex-col gap-0.5"
      >
        <GroupCaption>{ss.columnReps}</GroupCaption>
        <div className="flex gap-1">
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
    </div>
  );
}
