import { useMemo, useState } from "react";
import { Measure } from "@shared/components/ui/Measure";
import { Card } from "@shared/components/ui/Card";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { Segmented } from "@shared/components/ui/Segmented";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import { routinePagesMessages } from "@shared/i18n/uk.routinePages";
import { HabitHeatmap } from "./HabitHeatmap";
import { HabitRangeGrid } from "./HabitRangeGrid";
import { RoutineEmptyGate } from "./RoutineEmptyGate";
import {
  completionRateForRange,
  longestStreakAcrossHabits,
} from "../lib/streaks";
import {
  dateKeyMinusDays,
  isFlexibleHabit,
  roundedCompletionCounts,
} from "@sergeant/routine-domain";
import { anchoredTodayKey } from "../lib/dayAnchor";
import {
  ROUTINE_STATS_DEFAULT_RANGE,
  ROUTINE_STATS_RANGES,
  routineStatsRange,
  type RoutineStatsRangeId,
} from "../lib/statsRanges";
import type { RoutineState } from "../lib/types";

const COPY = routinePagesMessages.stats;

const rangeItems = ROUTINE_STATS_RANGES.map((r) => ({
  value: r.id,
  label: r.label,
}));

export interface RoutineStatsPanelProps {
  routine: RoutineState;
  currentStreak: number;
  hidden?: boolean;
}

export function RoutineStatsPanel({
  routine,
  currentStreak,
  hidden,
}: RoutineStatsPanelProps) {
  // Той самий анкер доби, що й решта web-routine (`lib/dayAnchor.ts`), не
  // окремий прямий виклик — інакше день тут і в сусідніх картках знову
  // могли б розійтись (unification audit 2026-08-31, finding 2.3).
  const todayKey = anchoredTodayKey();

  // Вибір зрізу навмисно не переживає перезавантаження: писати його в
  // localStorage означало б новий ключ в allowlist заради стану, який
  // дешевше перевибрати одним тапом.
  const [rangeId, setRangeId] = useState<RoutineStatsRangeId>(
    ROUTINE_STATS_DEFAULT_RANGE,
  );
  const range = routineStatsRange(rangeId);

  const summary = useMemo(() => {
    const habits = routine.habits || [];
    const completions = routine.completions || {};
    // Гнучкий аналог, як і `currentStreak` — інакше «Серія сьогодні» могла
    // показувати БІЛЬШЕ, ніж «Макс. серія» (unification audit 2026-08-31,
    // finding 1.22): жорсткий рекорд не бачив прощених пропусків, які
    // гнучка поточна серія вже пережила.
    const maxAllTime = longestStreakAcrossHabits(
      habits,
      completions,
      todayKey,
      routine.skips ?? {},
    );
    // `pausedFrom: todayKey` — заморозка минулого (ADR-0079 §2). Саме тут вона
    // найпомітніша: усі зрізи цілком лежать у минулому, тож без параметра
    // пауза, поставлена сьогодні, обнуляла б їх усі одразу.
    //
    // `skips`: «не зміг з причиною» виходить зі знаменника (канон §5), як у
    // сітці під цим підсумком (`grid.ts`, METRICS_VERSION 14) і у відсотку
    // календаря (`useRoutineDerivedData`). Без них один зріз казав про
    // заявлений пропуск дві різні речі: клітинка нейтральна, а відсоток
    // над нею рахував той самий день провалом (PR-R8, ревізія 2026-11-17).
    const rate = completionRateForRange(
      habits,
      completions,
      dateKeyMinusDays(todayKey, range.days - 1),
      todayKey,
      // «Не зміг» поза знаменником (канон §5, П-18 (А) 2026-11-18): той самий
      // знаменник, що в героєві, рядках по звичках, лідерах і картці звички.
      { pausedFrom: todayKey, skips: routine.skips ?? {} },
    );
    // Лічильник «N/M» лише по НЕгнучких звичках (рішення власника
    // 2026-11-29): у гнучкої знаменник дробовий, і «0/1 · 86%» читалось би як
    // помилка. Відсоток вище рахується по ВСІХ звичках.
    const hasFlexible = habits.some((h) => !h.archived && isFlexibleHabit(h));
    const countsRate = hasFlexible
      ? completionRateForRange(
          habits.filter((h) => !isFlexibleHabit(h)),
          completions,
          dateKeyMinusDays(todayKey, range.days - 1),
          todayKey,
          { pausedFrom: todayKey, skips: routine.skips ?? {} },
        )
      : rate;
    return {
      maxAllTime,
      rate,
      hasFlexible,
      counts: roundedCompletionCounts(
        countsRate.completed,
        countsRate.scheduled,
      ),
    };
  }, [
    routine.habits,
    routine.completions,
    routine.skips,
    todayKey,
    range.days,
  ]);

  // Поки позначок немає, «0%» і «серія 0» нічого не кажуть: стоїть факт
  // (screen-rules, правило 9).
  const hasMarks = Object.values(routine.completions || {}).some(
    (days) => days.length > 0,
  );
  const hasRate = hasMarks && summary.rate.scheduled > 0;

  if (routine.habits.length === 0) {
    return (
      <div
        role="tabpanel"
        id="routine-panel-stats"
        aria-labelledby="routine-tab-stats"
        hidden={hidden}
      >
        <RoutineEmptyGate className="py-7">
          <EmptyState className="py-7" title={messages.routine.emptyHabits} />
        </RoutineEmptyGate>
      </div>
    );
  }

  return (
    <div
      role="tabpanel"
      id="routine-panel-stats"
      aria-labelledby="routine-tab-stats"
      hidden={hidden}
      className="space-y-7"
    >
      {/* AI-DANGER: без `overflow-x-auto`, як і ряд чипів у «Огляді» — там
          скролер створював композиторний шар, який iOS малював зі зсувом
          (див. AI-DANGER у `RoutineCalendarPanel`). Чотири чипи вміщаються,
          а якщо колись ні — `Segmented` перенесе їх рядком. */}
      <Segmented
        style="soft"
        size="sm"
        variant="routine"
        ariaLabel="Діапазон статистики"
        className="[&>button]:shrink-0"
        items={rangeItems}
        value={rangeId}
        onChange={setRangeId}
      />

      {/* Єдиний тинт вкладки: підсумок зрізу (погоджене полотно 2026-12-22).
          Відсотка від нуля не буває: знаменник порожній, коли в зрізі нічого
          не заплановано, день позначено «Не зміг» або тижнева ціль гнучкої
          звички ще досяжна. «0%» читався б як провал, а назвати одну з
          причин було б здогадом, тож стоїть нейтральний факт. */}
      <Card
        as="section"
        prominence={hasRate ? "hero" : "panel"}
        tone={hasRate ? "routine" : undefined}
        aria-label="Зведена статистика"
      >
        <p
          className={cn(
            "text-style-overline",
            hasRate ? "text-routine-tint-label" : "text-muted",
          )}
        >
          {COPY.doneFor.replace("{range}", range.label.toLowerCase())}
        </p>
        {hasRate ? (
          <p className="mt-2 text-style-display text-text tabular-nums">
            <Measure value={Math.round(summary.rate.rate * 100)} unit="%" />
          </p>
        ) : (
          <p className="mt-2 text-style-body text-text">
            {hasMarks ? COPY.noRate : COPY.noMarks}
          </p>
        )}
        {hasRate && summary.counts.scheduled > 0 && (
          <>
            <p className="mt-2 text-style-label text-muted tabular-nums">
              {COPY.counts
                .replace("{done}", String(summary.counts.completed))
                .replace("{total}", String(summary.counts.scheduled))}
            </p>
            {/* Пояснення видиме, а не в `title`: на тач-пристрої наведення
                немає, і розбіжність «18/22» з відсотком по ВСІХ звичках
                лишалась би без пояснення. */}
            {summary.hasFlexible && (
              <p className="mt-1 text-style-label text-muted">
                {messages.routine.completionCountNote}
              </p>
            )}
          </>
        )}

        {/* Обидва числа — крос-звичкові МАКСИМУМИ, не «тримаю все N днів»:
            `currentStreak` приходить як `streakMax` (`flexibleMaxActiveStreak`
            по всіх звичках), `maxAllTime` — `longestStreakAcrossHabits`.
            Доти підписи казали «Серія сьогодні» й «Макс. серія», тобто людина
            читала агрегат як власну суцільну серію (знахідка PR-R10).

            AI-DANGER: це ДРУГА поверхня тієї ж знахідки. Першу
            (`streakText` у `RoutineCalendarHero.tsx`) виправили раніше — там
            підпис уже каже «найкраща серія». Пояснення в герої не вберегло
            цей файл: коментар у файлі А не боронить файл Б. Третя поверхня,
            рядок серії на хабі (`StreakIndicator` у
            `core/hub/dashboard/dashboardCards.tsx`), казала «N днів поспіль»
            до 2026-11-17. Четверта — тост віхи («Найкраща серія: N днів.»,
            `uk.routine.ts` → `streakMilestone`), названий 2026-11-18. Слово
            «найкраща» спільне навмисно, щоб усі поверхні називали одну
            величину однаково; міняєш формулювання — міняй у всіх. */}
        {hasMarks && (
          <p className="mt-3 flex flex-wrap items-baseline gap-x-1.5 text-style-label text-muted">
            <span>Найкраща серія:</span>
            <span>сьогодні</span>
            <span className="font-semibold text-text tabular-nums">
              {currentStreak}
            </span>
            <span aria-hidden className="text-subtle">
              ·
            </span>
            <span>за весь час</span>
            <span className="font-semibold text-text tabular-nums">
              {summary.maxAllTime}
            </span>
          </p>
        )}
      </Card>

      {range.view === "heatmap" && (
        // `key` навмисно: хітмап один раз відкручує viewport у правий край і
        // тримає це засувкою в ref, щоб перерахунок сітки не смикав юзера з
        // історії. При зміні вікна ширина сітки інша, тож потрібен свіжий
        // монтаж — інакше квартальний scrollLeft лишився б посеред року.
        <HabitHeatmap
          key={range.id}
          habits={routine.habits}
          completions={routine.completions}
          skips={routine.skips}
          historyWeeks={range.heatmapWeeks ?? 53}
          futureWeeks={range.heatmapFutureWeeks ?? 4}
          historyLabel={range.heatmapHistoryLabel ?? "рік"}
          {...(range.heatmapCaption ? { caption: range.heatmapCaption } : {})}
        />
      )}

      <HabitRangeGrid
        habits={routine.habits}
        completions={routine.completions}
        skips={routine.skips}
        days={range.days}
        hint={range.hint}
        showDots={range.view === "rows"}
      />
    </div>
  );
}
