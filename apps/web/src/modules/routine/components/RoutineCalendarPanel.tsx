import { flexibleMaxActiveStreak } from "@sergeant/routine-domain";
/**
 * Last validated: 2026-05-19
 * Status: Active
 */
import { useEffect, useMemo, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Icon } from "@shared/components/ui/Icon";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { RoutineEmptyGate } from "./RoutineEmptyGate";
import { HabitDetailSheet } from "./HabitDetailSheet";
import { FizrukDayPlanSheet } from "@fizruk/components/planning/FizrukDayPlanSheet";
import { completionNoteKey } from "../lib/completionNoteKey";
import { useCompletionNoteDrafts } from "../hooks/useCompletionNoteDrafts";
import { DayReportSheet } from "./DayReportSheet";
import {
  isFlexibleHabit,
  timeOfDayBucket,
  weekDoneCountExcludingDate,
  weeklyTargetForDate,
  type HabitSkip,
} from "@sergeant/routine-domain";
import { RoutineCalendarHero } from "./RoutineCalendarHero";
import { RoutineCalendarMonthGrid } from "./RoutineCalendarMonthGrid";
import { RoutineFeedRow } from "./RoutineFeedRow";
import { RoutineFeedControls, RoutineRangeSwitch } from "./RoutineFeedControls";
import {
  parseDateKey,
  habitScheduledOnDate,
} from "../lib/hubCalendarAggregate";
import { addDays, dateKeyFromDate } from "../lib/weekUtils";
import {
  useRoutineCalendarActions,
  useRoutineCalendarData,
} from "../context/RoutineCalendarContext";
import { InsightCard } from "@shared/components/ui/InsightCard";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { useAskAiQuotaExhausted } from "@shared/lib/insights/useAskAiQuota";
import { useStreakRecordPendingInsight } from "../hooks/useStreakRecordPendingInsight";
import { HabitTrail } from "./HabitTrail";
import { WeeklyGoalTicks } from "./WeeklyGoalTicks";
import {
  groupedFeed,
  isSkipped,
  singleDayFeed,
  type FeedItem,
} from "../lib/dayFeed";
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";

export interface RoutineCalendarPanelProps {
  hidden?: boolean;
}

export function RoutineCalendarPanel({
  hidden: panelHidden,
}: RoutineCalendarPanelProps) {
  const {
    rangeLabel,
    headlineDate,
    filtered,
    routine,
    currentStreak,
    completionRate,
    dayProgress,
    progressDayKey,
    timeMode,
    selectedDay,
    todayKey,
    shiftWeekStrip,
    setSelectedDay,
    setTimeMode,
    listQuery,
    setListQuery,
    tagFilter,
    setTagFilter,
    tagChips,
    monthCursor,
    monthTitle,
    goMonth,
    goToToday,
    cells,
    monthDayProgress,
    listIsEmpty,
    hasListFilter,
    hasNoHabits,
    grouped,
    canBulkMark,
  } = useRoutineCalendarData();

  const {
    applyTimeMode,
    onToggleHabit,
    onStepHabitCounter,
    setRoutine,
    onOpenModule,
    onBulkMarkDay,
    onOpenQuickAddHabit,
    onSetHabitSkip,
    onClearHabitSkip,
  } = useRoutineCalendarActions();
  const singleDay =
    timeMode === "today" || timeMode === "tomorrow" || timeMode === "day";
  const monthMode = timeMode === "month";
  // Пульт ховається лише там, де екран каже «додай першу звичку», і лише на
  // вкладці «Сьогодні»: з інших режимів людині треба мати чим вийти.
  const showControls =
    timeMode !== "today" || !(listIsEmpty && !hasListFilter && hasNoHabits);

  const streakInsight = useStreakRecordPendingInsight(routine);
  const askAiDisabled = useAskAiQuotaExhausted();

  const [listQueryDraft, setListQueryDraft] = useState(listQuery || "");
  const [prevListQuery, setPrevListQuery] = useState(listQuery);
  if (listQuery !== prevListQuery) {
    setPrevListQuery(listQuery);
    setListQueryDraft(listQuery || "");
  }
  useEffect(() => {
    const id = setTimeout(() => setListQuery(listQueryDraft), 200);
    return () => clearTimeout(id);
  }, [listQueryDraft, setListQuery]);
  const [dayReportOpen, setDayReportOpen] = useState(false);
  const [detail, setDetail] = useState<{
    habitId: string;
    date: string;
  } | null>(null);
  const [fizrukPlanDateKey, setFizrukPlanDateKey] = useState<string | null>(
    null,
  );

  // Completion-note draft store (debounced 300 ms flush + unmount safety)
  // lives in `hooks/useCompletionNoteDrafts.ts` so this panel stays under
  // the `max-lines:600` Hard Rule. See the hook for the WHY (keystroke
  // localStorage thrash) and unmount-flush invariant.
  const { noteDrafts, scheduleNoteFlush, flushNoteDraft } =
    useCompletionNoteDrafts(setRoutine);

  const feedItems = useMemo<FeedItem[]>(() => {
    if (!singleDay && !monthMode) return groupedFeed(grouped || []);
    const feed = singleDayFeed(grouped || [], routine.skips, {
      dayKey: progressDayKey,
      todayKey,
    });
    // У місяці заголовок один, дата обраного дня; порядок «невиконане
    // першим» лишається.
    return monthMode ? feed.filter((item) => item.kind === "event") : feed;
  }, [grouped, singleDay, monthMode, routine.skips, progressDayKey, todayKey]);

  // Залишаємо виконане видимим у наступні дні цього тижня. У день
  // відмітки є звичайний рядок, де її можна скасувати.
  const metGoals =
    timeMode === "today" && !hasListFilter
      ? routine.habits.flatMap((habit) => {
          if (!isFlexibleHabit(habit) || !habitScheduledOnDate(habit, todayKey))
            return [];
          const dates = routine.completions[habit.id];
          if (dates?.includes(todayKey)) return [];
          const target = weeklyTargetForDate(habit, todayKey);
          const done = weekDoneCountExcludingDate(dates, todayKey);
          return done >= target ? [{ habit, done, target }] : [];
        })
      : [];
  const onlyMetGoals =
    metGoals.length > 0 &&
    dayProgress.scheduled === 0 &&
    !filtered.some((event) => isSkipped(event, routine.skips));

  // Денний звіт іде за ТИМ днем, який показує кільце прогресу
  // (`progressDayKey` — обраний день для однодневних режимів, інакше
  // сьогодні), а не завжди за сьогодні: раніше звіт був прибитий до
  // `todayKey`, тож на «Завтра» кільце рахувало один день, а аркуш під
  // ним показував зовсім інший (аудит 2026-09, PR-R6).
  const scheduledHabitsForReport = routine.habits
    .filter((h) => !h.archived)
    .filter((h) => {
      // Гнучка звичка перестає бути запланованою, щойно тижневу ціль
      // добрано — без `weekDoneCount` предикат завжди істинний
      // (`schedule.ts`), тож звичка «3 рази на тиждень», виконана 3/3,
      // висіла б у звіті як «Пропущено» (аудит 2026-09, PR-R4).
      const weekDoneCount = isFlexibleHabit(h)
        ? weekDoneCountExcludingDate(routine.completions[h.id], progressDayKey)
        : undefined;
      return habitScheduledOnDate(h, progressDayKey, { weekDoneCount });
    })
    .map((h) => ({
      ...h,
      completed: (routine.completions[h.id] || []).includes(progressDayKey),
    }));

  // Позначки «не зміг» саме за день звіту, зведені в `habitId → HabitSkip`.
  const habitById = useMemo(
    () => new Map(routine.habits.map((h) => [h.id, h] as const)),
    [routine.habits],
  );

  const skipsForReportDay = useMemo(() => {
    const out: Record<string, HabitSkip> = {};
    for (const [habitId, byDate] of Object.entries(routine.skips || {})) {
      const s = byDate?.[progressDayKey];
      if (s) out[habitId] = s;
    }
    return out;
  }, [routine.skips, progressDayKey]);

  // Завтрашній ключ для узгодження стрічки з чипами (див. `onSelectDay`) —
  // рахується від СЬОГОДНІ, не від дня звіту: це навігаційний якір стрічки.
  const tomorrowKey = useMemo(
    () => dateKeyFromDate(addDays(parseDateKey(todayKey), 1)),
    [todayKey],
  );

  // Причину «Не зміг» видно й можна змінити лише у звіті: у стрічці її
  // прочитав би сторонній. Звіт показує `progressDayKey`, тож для іншого дня
  // тижня спершу відкриваємо той день.
  const openDayReport = (dateKey: string) => {
    if (dateKey !== progressDayKey) {
      setSelectedDay(dateKey);
      setTimeMode("day");
    }
    setDayReportOpen(true);
  };

  const dayLabel = formatUaWeekdayDate(parseDateKey(progressDayKey), {
    withYear: true,
  });
  return (
    <div
      role="tabpanel"
      id="routine-panel-calendar"
      aria-labelledby="routine-tab-calendar"
      hidden={panelHidden}
      className="mx-auto w-full max-w-2xl space-y-7"
    >
      {showControls && (
        <RoutineRangeSwitch timeMode={timeMode} applyTimeMode={applyTimeMode} />
      )}

      {monthMode ? (
        <RoutineCalendarMonthGrid
          monthCursor={monthCursor}
          monthTitle={monthTitle}
          cells={cells}
          monthDayProgress={monthDayProgress}
          completionRate={completionRate}
          selectedDay={selectedDay}
          todayKey={todayKey}
          goMonth={goMonth}
          goToToday={goToToday}
          onSelectDay={setSelectedDay}
        />
      ) : onlyMetGoals ? null : (
        <RoutineCalendarHero
          rangeLabel={rangeLabel}
          timeMode={timeMode}
          headlineDate={headlineDate}
          dayProgress={dayProgress}
          filteredCount={filtered.length}
          activeHabitsCount={routine.habits.filter((h) => !h.archived).length}
          completionRate={completionRate}
          currentStreak={currentStreak}
          skippedCount={
            timeMode === "week"
              ? filtered.filter((event) => isSkipped(event, routine.skips))
                  .length
              : scheduledHabitsForReport.filter(
                  (h) => !h.completed && skipsForReportDay[h.id],
                ).length
          }
          onOpenDayReport={() => setDayReportOpen(true)}
        />
      )}

      <DayReportSheet
        open={dayReportOpen}
        onClose={() => setDayReportOpen(false)}
        dayLabel={dayLabel}
        activeLeaders={
          dayReportOpen && currentStreak > 0
            ? routine.habits
                .filter(
                  (h) =>
                    flexibleMaxActiveStreak(
                      [h],
                      routine.completions,
                      todayKey,
                      routine.skips,
                    ) === currentStreak,
                )
                .map((h) => h.name)
            : []
        }
        scheduledHabits={scheduledHabitsForReport}
        onToggleHabit={onToggleHabit}
        dateKey={progressDayKey}
        todayKey={todayKey}
        skipsForDay={skipsForReportDay}
        onSetSkip={(habitId, reason) =>
          onSetHabitSkip(habitId, progressDayKey, reason)
        }
        onClearSkip={(habitId) => onClearHabitSkip(habitId, progressDayKey)}
      />

      {/* Список дня стоїть одразу під героєм (у місяці під календарем),
          тиждень і фільтр під ним.
          «Відмітити всі» тиха дія в шапці невиконаного, і лише коли там
          дві звички або більше. */}
      <section className="space-y-3 pb-2">
        {monthMode && (
          <SectionHeading
            as="h2"
            size="lg"
            meta={
              dayProgress.scheduled > 0
                ? messages.routine.month.dayCount
                    .replace("{done}", String(dayProgress.completed))
                    .replace("{total}", String(dayProgress.scheduled))
                : undefined
            }
          >
            {formatUaWeekdayDate(parseDateKey(selectedDay), {
              capitalize: true,
            })}
          </SectionHeading>
        )}
        {listIsEmpty && hasListFilter && (
          <EmptyState
            title="Нічого не знайшов"
            description={`Подій за цим фільтром немає${hasNoHabits ? " (і звичок ще немає)" : ""}.`}
            action={
              <Button
                tone="neutral"
                type="button"
                variant="outline"
                onClick={() => {
                  setTagFilter(null);
                  setListQuery("");
                }}
              >
                Скинути фільтри
              </Button>
            }
          />
        )}
        {monthMode && listIsEmpty && !hasListFilter && hasNoHabits && (
          // Без звичок «подій немає» може бути ще не прочитаною базою.
          <RoutineEmptyGate compact>
            <p className="text-style-body text-muted">
              {messages.routine.month.emptyDay}
            </p>
          </RoutineEmptyGate>
        )}
        {monthMode && listIsEmpty && !hasListFilter && !hasNoHabits && (
          <p className="text-style-body text-muted">
            {messages.routine.month.emptyDay}
          </p>
        )}
        {!monthMode && listIsEmpty && !hasListFilter && hasNoHabits && (
          // Поки читання локальної бази не дало першого рішення, а далі поки
          // копія не наздогнала акаунт (data-59/60), тут стан завантаження.
          <RoutineEmptyGate className="py-7">
            <EmptyState
              className="py-7"
              title={messages.routine.emptyHabits}
              action={
                <Button
                  variant="outline"
                  onClick={onOpenQuickAddHabit}
                  aria-haspopup="dialog"
                >
                  <Icon name="plus" size="sm" aria-hidden />
                  {messages.routine.newHabit}
                </Button>
              }
            />
            {timeMode === "today" && <HabitTrail />}
          </RoutineEmptyGate>
        )}
        {!monthMode &&
          listIsEmpty &&
          !hasListFilter &&
          !hasNoHabits &&
          metGoals.length === 0 && (
            <EmptyState
              compact
              title="Порожній період"
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setFizrukPlanDateKey(selectedDay)}
                >
                  заплануй тренування
                </Button>
              }
            />
          )}
        {feedItems.length > 0 && (
          // Per-day habit list is small (typically <20 items), so a plain map
          // is simpler and avoids Virtuoso's zero-height container problem when
          // the component lives in a normal page flow without a bounded scroll
          // container.
          <div>
            {feedItems.map((item, index) => {
              const key =
                item.kind === "header" ? `h_${item.label}` : `e_${item.e?.id}`;
              if (item.kind === "header") {
                return (
                  <SectionHeading
                    key={key}
                    as="h2"
                    size="lg"
                    variant={
                      item.label === timeOfDayBucket(null) ? "muted" : "text"
                    }
                    className={cn("mb-3", index > 0 && "mt-7")}
                    meta={item.count}
                    action={
                      canBulkMark && (item.count ?? 0) > 1 ? (
                        <Button
                          variant="text"
                          size="sm"
                          onClick={onBulkMarkDay}
                        >
                          {messages.routine.bulkMarkAll}
                        </Button>
                      ) : undefined
                    }
                  >
                    {item.label}
                  </SectionHeading>
                );
              }
              return (
                <RoutineFeedRow
                  key={key}
                  e={item.e}
                  routine={routine}
                  todayKey={todayKey}
                  oneDay={singleDay || monthMode}
                  habit={
                    item.e.habitId ? habitById.get(item.e.habitId) : undefined
                  }
                  onToggleHabit={onToggleHabit}
                  onStepHabitCounter={onStepHabitCounter}
                  onOpenModule={onOpenModule}
                  onOpenDetail={setDetail}
                  onOpenPlan={setFizrukPlanDateKey}
                  onOpenDayReport={openDayReport}
                />
              );
            })}
          </div>
        )}
        {metGoals.map(({ habit, done, target }) => (
          <p
            key={habit.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-style-body text-text tabular-nums"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {habit.name} · {done} з {target} цього тижня
            </span>
            <WeeklyGoalTicks done={done} target={target} />
          </p>
        ))}
        {onlyMetGoals && (
          <Button variant="text" onClick={() => setDayReportOpen(true)}>
            {messages.routine.dayReport}
          </Button>
        )}
        {monthMode && routine.prefs.showFizrukInCalendar !== false && (
          <Button
            variant="text"
            className="-ml-2"
            onClick={() => setFizrukPlanDateKey(selectedDay)}
          >
            {messages.routine.month.planWorkout}
          </Button>
        )}
      </section>

      {/* Інсайт майже-рекорду стоїть під списком, бо список дня головний
          зміст екрана. Вечірню «N звичок чекають» тут не показуємо: список
          прямо над нею показує ті самі звички (у хабі вона лишається через
          `useRoutineInsights`). */}
      {streakInsight && !monthMode && (
        <InsightCard
          id={streakInsight.id}
          title={streakInsight.title}
          subtitle={streakInsight.subtitle}
          onActivate={() => applyTimeMode("today")}
          onAskAi={() =>
            emitHubBus("openChat", {
              message: streakInsight.askAiPrompt,
              autoSend: false,
            })
          }
          askAiDisabled={askAiDisabled}
        />
      )}

      {/* Пульт фільтрації живе окремо, див. `RoutineFeedControls`:
          там і чому умова показу саме така. */}
      {showControls && (
        <RoutineFeedControls
          timeMode={timeMode}
          selectedDay={selectedDay}
          todayKey={todayKey}
          tomorrowKey={tomorrowKey}
          shiftWeekStrip={shiftWeekStrip}
          setSelectedDay={setSelectedDay}
          setTimeMode={setTimeMode}
          listQueryDraft={listQueryDraft}
          setListQueryDraft={setListQueryDraft}
          tagFilter={tagFilter}
          setTagFilter={setTagFilter}
          tagChips={tagChips}
          showFizruk={routine.prefs.showFizrukInCalendar !== false}
          showFinykSubs={
            routine.prefs.showFinykSubscriptionsInCalendar !== false
          }
          habitsCount={routine.habits.filter((h) => !h.archived).length}
        />
      )}

      {detail && (
        <HabitDetailSheet
          habitId={detail.habitId}
          routine={routine}
          setRoutine={setRoutine}
          onClose={() => {
            flushNoteDraft(detail.habitId, detail.date);
            setDetail(null);
          }}
          dayNote={
            (routine.completions[detail.habitId] || []).includes(
              detail.date,
            ) ? (
              <Input
                className="routine-touch-field w-full min-w-0"
                placeholder="Нотатка до відмітки"
                aria-label="Нотатка до відмітки"
                value={
                  noteDrafts[completionNoteKey(detail.habitId, detail.date)]
                    ?.value ??
                  routine.completionNotes?.[
                    completionNoteKey(detail.habitId, detail.date)
                  ] ??
                  ""
                }
                onChange={(ev) =>
                  scheduleNoteFlush(
                    detail.habitId,
                    detail.date,
                    ev.target.value,
                  )
                }
                onBlur={() => flushNoteDraft(detail.habitId, detail.date)}
              />
            ) : undefined
          }
        />
      )}
      <FizrukDayPlanSheet
        dateKey={fizrukPlanDateKey}
        onClose={() => setFizrukPlanDateKey(null)}
      />
    </div>
  );
}
