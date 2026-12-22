import { flexibleMaxActiveStreak } from "@sergeant/routine-domain";
/**
 * Last validated: 2026-05-19
 * Status: Active
 */
import { useEffect, useMemo, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { RoutineMomentLine } from "./RoutineMomentLine";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { RoutineEmptyGate } from "./RoutineEmptyGate";
import { HabitDetailSheet } from "./HabitDetailSheet";
import { FizrukDayPlanSheet } from "@fizruk/components/planning/FizrukDayPlanSheet";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { completionNoteKey } from "../lib/completionNoteKey";
import { useCompletionNoteDrafts } from "../hooks/useCompletionNoteDrafts";
import { DayReportSheet } from "./DayReportSheet";
import {
  habitCountTarget,
  isFlexibleHabit,
  timeOfDayBucket,
  weekDoneCountExcludingDate,
  type HabitSkip,
} from "@sergeant/routine-domain";
import { RoutineCalendarHero } from "./RoutineCalendarHero";
import { RoutineCalendarMonthGrid } from "./RoutineCalendarMonthGrid";
import { RoutineFeedControls } from "./RoutineFeedControls";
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
import {
  groupedFeed,
  isSkipped,
  singleDayFeed,
  type FeedItem,
} from "../lib/dayFeed";
import { HabitStateButton } from "./HabitStateButton";
import { HabitCounterControl } from "./HabitCounterControl";
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";

/** Підпис рядка без службового «Звичка»: рядок і так звичка (v3.2, 11). */
function rowSubtitle(subtitle: string): string {
  const rest = subtitle.replace(/^Звичка(?: · )?/, "");
  return rest ? ` · ${rest}` : "";
}

/**
 * Підпис рядка в режимі одного дня: без дати й без «Звичка»/«Зроблено»
 * (стан і так на кнопці). Порожній рядок означає «підпису немає».
 */
function singleDayDetail(subtitle: string): string {
  return subtitle.replace(/^(?:Звичка|Зроблено)(?: · )?/, "").trim();
}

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
    dayCounts,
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

  const feedItems = useMemo<FeedItem[]>(
    () =>
      singleDay
        ? singleDayFeed(grouped || [], routine.skips, {
            dayKey: progressDayKey,
            todayKey,
          })
        : groupedFeed(grouped || []),
    [grouped, singleDay, routine.skips, progressDayKey, todayKey],
  );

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
      className="space-y-7"
    >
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
          scheduledHabitsForReport.filter(
            (h) => !h.completed && skipsForReportDay[h.id],
          ).length
        }
        onOpenDayReport={() => setDayReportOpen(true)}
      />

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

      {/* Список дня стоїть одразу під героєм, фільтри й тиждень під ним.
          «Відмітити всі» тиха дія в шапці невиконаного, і лише коли там
          дві звички або більше. */}
      <section className="space-y-3 pb-2 max-w-2xl mx-auto">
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
        {listIsEmpty && !hasListFilter && hasNoHabits && (
          // Поки читання локальної бази не дало першого рішення, а далі поки
          // копія не наздогнала акаунт (data-59/60), тут стан завантаження.
          <RoutineEmptyGate className="py-7">
            <EmptyState className="py-7" title={messages.routine.emptyHabits} />
          </RoutineEmptyGate>
        )}
        {listIsEmpty && !hasListFilter && !hasNoHabits && (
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
              const e = item.e;
              // Capture as a const so TypeScript narrows it to `string` inside
              // the guarded closures below without a non-null assertion.
              const habitId = e.habitId;
              // Звичка з лічильником (Р-1 (а)): «−» / «2 з 3» / «+» замість
              // кружка, якщо модуль дав дію кроку.
              const counterHabit = habitId ? habitById.get(habitId) : undefined;
              const counterTarget = onStepHabitCounter
                ? habitCountTarget(counterHabit)
                : null;
              const counterUnit = counterHabit?.countUnit ?? undefined;
              const skipped = isSkipped(e, routine.skips);
              const dayDetail = skipped
                ? messages.routine.dayFeed.skipped
                : singleDayDetail(e.subtitle);
              return (
                <div key={key} className="">
                  <SwipeToAction
                    onSwipeRight={
                      habitId && !e.completed && !skipped && e.date <= todayKey
                        ? () => onToggleHabit(habitId, e.date)
                        : undefined
                    }
                    onSwipeLeft={
                      habitId && e.completed
                        ? () => onToggleHabit(habitId, e.date)
                        : undefined
                    }
                    // Кнопка стану вже виконує дію свайпу. Дубль поверх неї
                    // перехоплює клік мишею навіть за нульової прозорості.
                    showDesktopActions={counterTarget !== null}
                    leftLabel="Виконано"
                    leftColor="bg-success-strong"
                    rightLabel="Скасувати"
                    rightColor="bg-brand-strong"
                  >
                    <div
                      className={cn(
                        "border-b border-line py-1.5 flex flex-col gap-2",
                        counterTarget !== null && "pointer-fine:pr-12",
                      )}
                    >
                      <div className="flex items-start justify-between gap-3 sm:gap-2">
                        <div
                          className={cn(
                            "min-w-0 flex-1 flex flex-col justify-center",
                            (e.habitId || e.fizruk) &&
                              "cursor-pointer min-h-[44px] rounded-lg focus-ring",
                          )}
                          role={e.habitId || e.fizruk ? "button" : undefined}
                          tabIndex={e.habitId || e.fizruk ? 0 : undefined}
                          onClick={() => {
                            if (e.habitId)
                              setDetail({ habitId: e.habitId, date: e.date });
                            else if (e.fizruk) setFizrukPlanDateKey(e.date);
                          }}
                          onKeyDown={(ev) => {
                            if (
                              (e.habitId || e.fizruk) &&
                              (ev.key === "Enter" || ev.key === " ")
                            ) {
                              ev.preventDefault();
                              if (e.habitId)
                                setDetail({ habitId: e.habitId, date: e.date });
                              else if (e.fizruk) setFizrukPlanDateKey(e.date);
                            }
                          }}
                          aria-label={
                            e.habitId
                              ? `Деталі: ${e.title}`
                              : e.fizruk
                                ? `План тренування: ${e.title}`
                                : undefined
                          }
                        >
                          <p className="font-semibold text-text text-style-label-lg leading-snug [overflow-wrap:anywhere]">
                            {e.title}
                          </p>
                          {singleDay ? (
                            // Один день: дата вже в заголовку, стан видно з
                            // кнопки праворуч. Лишається лише те, що додає
                            // інформацію (час, «2 з 3»), повторний аудит
                            // слопу 2026-12-15.
                            dayDetail && (
                              <p className="text-style-label text-muted mt-0.5">
                                {dayDetail}
                              </p>
                            )
                          ) : (
                            <p className="text-style-label text-muted mt-0.5">
                              {parseDateKey(e.date).toLocaleDateString(
                                "uk-UA",
                                {
                                  weekday: "short",
                                  day: "numeric",
                                  month: "short",
                                },
                              )}
                              {skipped
                                ? ` · ${messages.routine.dayFeed.skipped}`
                                : rowSubtitle(e.subtitle)}
                            </p>
                          )}
                        </div>
                        <div className="flex items-start gap-2 shrink-0">
                          {e.fizruk && (
                            <Button
                              tone="neutral"
                              size="sm"
                              variant="outline"
                              className="h-9! px-3! text-style-label"
                              type="button"
                              onClick={() => setFizrukPlanDateKey(e.date)}
                            >
                              Деталі
                            </Button>
                          )}
                          {e.finykSub && typeof onOpenModule === "function" && (
                            <Button
                              tone="neutral"
                              size="sm"
                              variant="outline"
                              className="h-9! px-3! text-style-label"
                              type="button"
                              onClick={() =>
                                onOpenModule("finyk", { hash: "assets" })
                              }
                            >
                              Фінік
                            </Button>
                          )}
                          {habitId && counterTarget !== null && !skipped && (
                            <HabitCounterControl
                              name={e.title}
                              count={routine.counts?.[habitId]?.[e.date] ?? 0}
                              target={counterTarget}
                              unit={counterUnit}
                              done={e.completed === true}
                              futureDay={e.date > todayKey}
                              onStep={(d) =>
                                onStepHabitCounter?.(habitId, e.date, d)
                              }
                            />
                          )}
                          {habitId && (counterTarget === null || skipped) && (
                            <HabitStateButton
                              completed={e.completed === true}
                              futureDay={e.date > todayKey}
                              skipped={skipped}
                              onClick={() =>
                                skipped
                                  ? openDayReport(e.date)
                                  : onToggleHabit(habitId, e.date)
                              }
                              aria-label={
                                skipped
                                  ? messages.routine.dayFeed.skippedChange.replace(
                                      "{name}",
                                      e.title,
                                    )
                                  : `Виконано: ${e.title}`
                              }
                            />
                          )}
                        </div>
                      </div>
                      {habitId && (
                        <RoutineMomentLine target={habitId} onDate={e.date} />
                      )}
                      {/* Нотатка відкривається тапом по рядку (аркуш
                          деталей); у рядку лише вона сама, коли вже є. */}
                      {habitId &&
                        e.completed &&
                        routine.completionNotes?.[
                          completionNoteKey(habitId, e.date)
                        ] && (
                          <p className="text-style-label text-muted [overflow-wrap:anywhere]">
                            {
                              routine.completionNotes[
                                completionNoteKey(habitId, e.date)
                              ]
                            }
                          </p>
                        )}
                    </div>
                  </SwipeToAction>
                </div>
              );
            })}
          </div>
        )}
        {/* Вхід «нова звичка» рядком у кінці списку (redesign v3, PR4b),
            замість смуги над tab bar. Він же єдина дія порожнього стану. */}
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => onOpenQuickAddHabit()}
        >
          <Icon name="plus" size="md" aria-hidden />
          {messages.routine.newHabit}
        </Button>
      </section>

      {/* Інсайт майже-рекорду стоїть під списком, бо список дня головний
          зміст екрана. Вечірню «N звичок чекають» тут не показуємо: список
          прямо над нею показує ті самі звички (у хабі вона лишається через
          `useRoutineInsights`). */}
      {streakInsight && (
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
          там і умова показу, і чому вона саме така. Предикат ТОЧНО той
          самий, що й у порожнього стану «Почни з однієї звички» вище:
          пульт зникає рівно тоді, коли ми й так кажемо «додай першу». */}
      {!(listIsEmpty && !hasListFilter && hasNoHabits) && (
        <RoutineFeedControls
          timeMode={timeMode}
          applyTimeMode={applyTimeMode}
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

      {timeMode === "month" && (
        <RoutineCalendarMonthGrid
          monthCursor={monthCursor}
          monthTitle={monthTitle}
          cells={cells}
          dayCounts={dayCounts}
          selectedDay={selectedDay}
          goMonth={goMonth}
          goToToday={goToToday}
          onSelectDay={setSelectedDay}
          showFizrukShortcut={routine.prefs.showFizrukInCalendar !== false}
          onPlanFizruk={setFizrukPlanDateKey}
          flatGroupedItems={feedItems}
          onToggleHabit={onToggleHabit}
          todayKey={todayKey}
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
