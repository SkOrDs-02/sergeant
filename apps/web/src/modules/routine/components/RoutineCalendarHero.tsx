/**
 * Last validated: 2026-05-19
 * Status: Active
 */
import { useEffect } from "react";
import { pluralDays } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Measure } from "@shared/components/ui/Measure";
import { messages } from "@shared/i18n/uk";
import { routinePagesMessages } from "@shared/i18n/uk.routinePages";
import {
  ANALYTICS_EVENTS,
  trackEvent,
} from "../../../core/observability/analytics";
import { DayProgress, pluralSkips } from "./DayProgress";
import { RoutineMomentLine } from "./RoutineMomentLine";
import { DAY_TARGET } from "../../../core/insights/moments/moments";
import type { RoutineTimeMode } from "../context/RoutineCalendarContext";
import { useRoutineReadBootPending } from "../hooks/useRoutineReadBootPending";
import { useStreakFlame } from "../hooks/useStreakFlame";
import { claimStreakShownOnce, markStreakSeen } from "../lib/streakExposure";

/**
 * Назва зрізу для кікера героя. Раніше там був хардкод «Сьогоднішні звички»
 * на всі режими, тож «Сьогодні» і «Місяць» читались однаково — надто що в
 * режимі місяця заголовок теж показував сьогоднішню дату (репорт власника
 * 2026-08-17). Мод-залежний `rangeLabel` існував, але йшов лише в
 * `aria-label`, тобто його чув скрінрідер і не бачило око.
 *
 * Тут саме іменникові фрази, а не назви кнопок: кікер описує, ЩО за набір
 * показано, а конкретну дату чи діапазон дає заголовок під ним.
 */
const SLICE_LABEL: Record<RoutineTimeMode, string> = {
  today: "Звички на сьогодні",
  tomorrow: "Звички на завтра",
  day: "Звички за день",
  week: "Звички за тиждень",
  month: "Звички за місяць",
};

/**
 * Порожній стан лічильника дня — той самий хардкод «на сьогодні», що і
 * `SLICE_LABEL` мав до 2026-08-17, лише тепер у прогрес-рядку: `dayProgress`
 * рахує `progressDayKey` (обраний день на today/tomorrow/day, інакше
 * сьогодні — тиждень/місяць не мають одного «дня прогресу»,
 * `useRoutineDerivedData`), а рядок називав його «сьогодні» завжди. На
 * «Завтра» це читалось як «на завтра немає жодної звички», хоча йшлось про
 * завтрашній день (аудит 2026-09, PR-R6).
 */
const DAY_PROGRESS_EMPTY_LABEL: Record<RoutineTimeMode, string> = {
  today: "На сьогодні немає запланованих звичок",
  tomorrow: "На завтра немає запланованих звичок",
  day: "На цей день немає запланованих звичок",
  week: "На цей тиждень немає запланованих звичок",
  month: "На сьогодні немає запланованих звичок",
};

export interface RoutineCalendarHeroProps {
  rangeLabel: string;
  timeMode: RoutineTimeMode;
  headlineDate: string;
  dayProgress: { completed: number; scheduled: number };
  filteredCount: number;
  activeHabitsCount: number;
  completionRate: { rate: number; completed: number; scheduled: number };
  currentStreak: number;
  /** Скільки разів за показаний період позначено «Не зміг». */
  skippedCount?: number;
  onOpenDayReport: () => void;
}

/** H hero: progress count, N segments and one day-report entry. */
export function RoutineCalendarHero({
  rangeLabel,
  timeMode,
  headlineDate,
  dayProgress,
  activeHabitsCount,
  completionRate,
  currentStreak,
  skippedCount = 0,
  onOpenDayReport,
}: RoutineCalendarHeroProps) {
  // «N з M виконано» тут не пишемо: те саме число вже стоїть у прогресі,
  // а список звичок одразу під героєм. Текстом лишається лише порожній день,
  // бо прогрес тоді показує тире.
  const streakText =
    currentStreak > 0
      ? `Найдовша активна серія ${currentStreak} ${pluralDays(currentStreak)}`
      : "";
  // Тиждень і місяць показують свій підсумок, а не сьогоднішній день під
  // назвою «за місяць». Окремий день (і порожній список) лишається лічильником.
  const weekSkips = timeMode === "week" && skippedCount > 0;
  const periodSummary =
    (timeMode === "week" || timeMode === "month") &&
    completionRate.scheduled > 0;
  const metaText = [
    // Без жодної звички порожній стан уже показує список нижче, дубль не потрібен.
    periodSummary ||
    dayProgress.scheduled > 0 ||
    skippedCount > 0 ||
    activeHabitsCount === 0
      ? ""
      : DAY_PROGRESS_EMPTY_LABEL[timeMode],
    streakText,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasData = periodSummary || dayProgress.scheduled > 0;
  const flame = useStreakFlame(currentStreak);
  // Читання бази ще йде і звичок немає: «–» нейтральний, а не остаточний.
  const bootPending = useRoutineReadBootPending() && activeHabitsCount === 0;

  // Експозиція стріку (Хвиля 2, `routine_streak_shown`).
  //
  // ЛЕДЖЕР оновлюється на кожній зміні видимості/лічильника — він відповідає
  // на питання «коли полумʼя востаннє було на екрані». ПОДІЯ ж емітиться
  // рівно раз на (день пристрою, поверхню): цей екран ре-рендериться на
  // КОЖЕН toggle звички, і наївний emit роздув би знаменник у десятки разів,
  // обваливши conversion checkin/shown у нуль на рівному місці.
  //
  // ПОПЕРЕДЖЕННЯ ПРО ВИСНОВОК: `flame.visible === (streakDays > 0)`
  // (`useStreakFlame`), а полумʼя живе на тому ж екрані, що й чекбокси. Тому
  // зріз «бачив полумʼя vs ні» — це порівняння когорт «стрік > 0» і
  // «стрік = 0», а НЕ тест стимулу. Чесну варіацію дає лише
  // streak-record-карточка (вона їде як `value_signal_shown`,
  // `surface: "module"`). Не агрегувати обидві поверхні в один булеан.
  useEffect(() => {
    if (!flame.visible) return;
    markStreakSeen({ surface: "hero_flame", streakDays: flame.count });
    if (!claimStreakShownOnce("hero_flame")) return;
    trackEvent(ANALYTICS_EVENTS.ROUTINE_STREAK_SHOWN, {
      surface: "hero_flame",
      streak_days: flame.count,
      scope: "max_across_habits",
    });
  }, [flame.visible, flame.count]);

  // Без жодної звички лічити нічого: факт і перша дія стоять у списку нижче
  // (screen-rules, правило 9).
  if (
    activeHabitsCount === 0 &&
    !hasData &&
    skippedCount === 0 &&
    !bootPending
  ) {
    return null;
  }

  // H replaces the flame glyph with text; keep the historical analytics
  // surface "hero_flame" so existing exposure/check-in funnels stay intact.
  return (
    <Card
      as="section"
      prominence={hasData ? "hero" : "panel"}
      tone={hasData ? "routine" : undefined}
      aria-label={rangeLabel}
    >
      <p
        className={
          hasData
            ? "text-style-overline text-routine-tint-label mb-2"
            : "text-style-overline text-muted mb-2"
        }
      >
        {SLICE_LABEL[timeMode]}
      </p>
      {periodSummary || weekSkips ? (
        <>
          <div className="flex min-h-11 flex-wrap items-baseline justify-between gap-2">
            {periodSummary && (
              <p className="text-style-display text-text tabular-nums">
                <Measure
                  value={Math.round(completionRate.rate * 100)}
                  unit="%"
                />
              </p>
            )}
            {weekSkips && (
              <p className="text-style-body text-text tabular-nums">
                {skippedCount} {pluralSkips(skippedCount)}
              </p>
            )}
            <Button variant="text" onClick={onOpenDayReport}>
              {messages.routine.dayReport}
            </Button>
          </div>
          {/* Гнучкі звички дають дробові частки: тоді говорить лише відсоток. */}
          {periodSummary &&
            Number.isInteger(completionRate.completed) &&
            Number.isInteger(completionRate.scheduled) && (
              <p className="mt-2 text-style-label text-muted tabular-nums">
                {routinePagesMessages.stats.counts
                  .replace("{done}", String(completionRate.completed))
                  .replace("{total}", String(completionRate.scheduled))}
              </p>
            )}
        </>
      ) : (
        <DayProgress
          completed={dayProgress.completed}
          scheduled={dayProgress.scheduled}
          skipped={skippedCount}
          onClick={onOpenDayReport}
          pending={bootPending}
        />
      )}
      {/* «Сьогодні» вже сказано назвою зрізу, дата потрібна іншим дням. */}
      {timeMode !== "today" && (
        <p className="mt-3 text-style-label text-muted">{headlineDate}</p>
      )}
      {metaText && (
        <p className="mt-3 text-style-label text-muted">{metaText}</p>
      )}
      {timeMode === "today" && (
        <RoutineMomentLine target={DAY_TARGET} className="mt-2" />
      )}
    </Card>
  );
}
