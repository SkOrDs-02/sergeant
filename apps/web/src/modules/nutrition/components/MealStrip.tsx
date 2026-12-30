/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Числа дня в hero Їжі: з ціллю залишок до неї, без цілі зʼїдене поруч із
 * «Задати ціль», далі макроси. Прийоми стоять рядками під hero (`MealRows`),
 * рішення власника 2026-12-22.
 *
 * AI-CONTEXT: назва навмисно НЕ `DayStrip` — цей файл уже існує
 * (`./DayStrip.tsx`) і рендерить годинний розподіл калорій.
 */
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";
import { formatNumberUk } from "@sergeant/shared";
import { REMAINING_TODAY_LABEL } from "../lib/nextMealLabel";

export interface MealStripMacro {
  label: string;
  /**
   * `null` — спожите ще невідоме (перший pull свіжого пристрою ще йде):
   * рендериться тире без одиниці, а не «0 г», бо нуль читався б як факт.
   */
  consumed: number | null;
  /** `0` means "no goal for this macro" — renders fact only (рішення 4). */
  goal: number;
  unit?: string;
}

export interface MealStripProps {
  /** Зʼїдено за день. */
  totalKcal: number;
  /** `null` — норма не задана (`prefs.dailyTargetKcal <= 0`). */
  goalKcal: number | null;
  /** «лишилось на …» / «лишилось сьогодні» — з `nextMealLabel`. */
  remainingLabel: string;
  macros: MealStripMacro[];
  /**
   * CTA-обробник, коли норми немає. Без нього кнопка НЕ рендериться:
   * увімкнена кнопка, яка нічого не робить, гірша за її відсутність
   * (порожній стан лишається чесним — стрічка за фактом без залишку).
   */
  onSetGoal?: (() => void) | undefined;
  /**
   * День без жодного запису: нулів калорій і макросів не показуємо,
   * лишається залишок, ціль і дія у викликача.
   */
  emptyDay?: boolean | undefined;
}

const REMAINING_ON_PREFIX = "лишилось на ";

/**
 * Доступна назва блока залишку: єдине тут, що є картинкою з числом.
 */
function buildRemainingAriaLabel(
  remaining: number,
  remainingLabel: string,
): string {
  const sentence =
    remaining < 0
      ? `${Math.round(Math.abs(remaining))} ккал понад ціль`
      : remainingLabel === REMAINING_TODAY_LABEL
        ? `лишилось ${Math.round(remaining)} ккал сьогодні`
        : remainingLabel.startsWith(REMAINING_ON_PREFIX)
          ? `лишилось ${Math.round(remaining)} ккал на ${remainingLabel.slice(
              REMAINING_ON_PREFIX.length,
            )}`
          : remainingLabel;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/** На скільки спожите перевищує ціль; `0` на межі, нижче цілі і без цілі. */
export function macroOverage(consumed: number, goal: number): number {
  return goal > 0 && consumed > goal ? consumed - goal : 0;
}

export function MealStrip({
  totalKcal,
  goalKcal,
  remainingLabel,
  macros,
  onSetGoal,
  emptyDay = false,
}: MealStripProps) {
  const remaining = goalKcal != null ? goalKcal - totalKcal : null;

  return (
    <div className="@container flex flex-col gap-4">
      {/* `rem` у межі контейнера росте разом зі шрифтом системи: при великому
          кеглі Б / Ж / В стають рядками, а не лягають одне на одного. */}
      {goalKcal != null && remaining != null && (
        <div
          role="img"
          aria-label={buildRemainingAriaLabel(remaining, remainingLabel)}
        >
          {remaining < 0 ? (
            /* Без мінуса: підпис поруч уже каже «понад ціль», і
               «−250 … понад ціль» читалось як подвійне заперечення. */
            <p className="text-style-display text-text tabular-nums">
              {formatNumberUk(Math.round(Math.abs(remaining)))}{" "}
              <span className="inline-block text-style-label text-text">
                {messages.nutrition.heroStrip.overshootSuffix}
              </span>
            </p>
          ) : (
            <p className="text-style-display text-text tabular-nums">
              {formatNumberUk(Math.round(remaining))}{" "}
              <span className="inline-block text-style-label text-text">
                {messages.nutrition.heroStrip.kcalUnit} · {remainingLabel}
              </span>
            </p>
          )}
        </div>
      )}

      {goalKcal == null && (totalKcal > 0 || onSetGoal) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          {totalKcal > 0 && (
            <p className="text-style-display text-text tabular-nums">
              {formatNumberUk(Math.round(totalKcal))}{" "}
              <span className="inline-block text-style-label text-text">
                {messages.nutrition.heroStrip.kcalUnit}
              </span>
            </p>
          )}
          {onSetGoal && (
            <Button
              variant="text"
              size={emptyDay ? "sm" : "md"}
              className={
                emptyDay ? "min-h-11 w-full whitespace-normal" : undefined
              }
              onClick={onSetGoal}
            >
              {messages.nutrition.heroStrip.ctaSetGoal}
            </Button>
          )}
        </div>
      )}

      {!emptyDay && (
        <ul
          aria-label={messages.nutrition.macrosToday}
          className="grid grid-cols-3 gap-3 @max-[15.5rem]:grid-cols-1"
        >
          {macros.map((m) => {
            const unit = m.unit ?? "г";
            // Без цілі смуга лишається ПОРОЖНЬОЮ, а не повною.
            //
            // Тут стояло `m.consumed > 0 ? 100 : 0`, тобто 12 г білка без
            // заданої цілі малювали повний трек — візуальне «готово» там, де
            // готовності не існує, бо немає з чим порівнювати. Підпис поруч
            // це вже знав і чесно ховав знаменник (`m.goal > 0 ? " / N" : ""`),
            // тож смуга суперечила числу над собою (знахідка PR-N7, аудит
            // 2026-09-13). Порожній трек читається як «цілі немає», і це
            // правда; число поруч несе сам факт спожитого.
            if (m.consumed == null) {
              // Перший pull ще йде: спожите невідоме. Тире замість «0 г» і
              // порожній трек; ціль, якщо вже відома, лишається знаменником.
              return (
                <li key={m.label} className="flex flex-col gap-1">
                  <div className="flex flex-col text-style-label text-text tabular-nums @max-[15.5rem]:flex-row @max-[15.5rem]:flex-wrap @max-[15.5rem]:justify-between @max-[15.5rem]:gap-x-3">
                    <span>{m.label}</span>
                    <span className="whitespace-nowrap font-semibold">
                      —{m.goal > 0 ? ` / ${m.goal} ${unit}` : ""}
                    </span>
                  </div>
                  <div
                    role="img"
                    aria-label={`${m.label}: ${coreMessages.firstCloudPull.loadingTitle}`}
                    className="h-[3px] rounded-[3px] bg-line overflow-hidden"
                  />
                </li>
              );
            }
            const pct =
              m.goal > 0
                ? Math.min(100, Math.round((m.consumed / m.goal) * 100))
                : 0;
            const over = macroOverage(m.consumed, m.goal);
            return (
              <li key={m.label} className="flex flex-col gap-1">
                <div className="flex flex-col text-style-label text-text tabular-nums @max-[15.5rem]:flex-row @max-[15.5rem]:flex-wrap @max-[15.5rem]:justify-between @max-[15.5rem]:gap-x-3">
                  <span>{m.label}</span>
                  {/* Перевищення — окремим nowrap-шматком: у колонці третини
                    картки на 360px або зі збільшеним шрифтом «350 / 200 г
                    +150 г» одним nowrap-рядком вилазив за край картки. */}
                  <span className="flex flex-wrap gap-x-1 font-semibold">
                    <span className="whitespace-nowrap">
                      {m.consumed}
                      {m.goal > 0 ? ` / ${m.goal}` : ""} {unit}
                    </span>
                    {over > 0 && (
                      <span className="whitespace-nowrap">
                        +{formatNumberUk(Math.round(over))} {unit}
                      </span>
                    )}
                  </span>
                </div>
                {m.goal > 0 && (
                  <div
                    role="img"
                    aria-label={
                      m.goal > 0
                        ? `${m.label}: ${m.consumed} з ${m.goal} ${unit}${
                            over > 0
                              ? `, на ${Math.round(over)} ${unit} понад ціль`
                              : ""
                          }`
                        : `${m.label}: ${m.consumed} ${unit}`
                    }
                    className="h-[3px] rounded-[3px] bg-line overflow-hidden"
                  >
                    <div
                      className="h-full rounded-[3px] bg-chart-nutrition motion-safe:transition-[width] motion-safe:duration-slow"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
