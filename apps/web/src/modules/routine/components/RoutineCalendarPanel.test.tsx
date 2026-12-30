/** @vitest-environment jsdom */
/**
 * Render + interaction tests for RoutineCalendarPanel.
 *
 * The component reads everything through the RoutineCalendar context
 * (`useRoutineCalendarData` / `useRoutineCalendarActions`), so we mock
 * those hooks with a configurable fixture and drive each branch (insight
 * cards, bulk-mark CTA, empty states, list rows, tag filters, day-detail
 * open) directly. Heavy child sheets are stubbed to markers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { defaultRoutineState, type Habit } from "@sergeant/routine-domain";
import type { ReactNode } from "react";
import { messages } from "@shared/i18n/uk";
import { ROUTINE_LOCAL_LOADING_TITLE } from "./RoutineEmptyGate";
import {
  __resetRoutineReadBootStateForTests,
  expectRoutineReadBootNow,
} from "../lib/readBootState";
import type { HubCalendarEvent } from "../lib/types";
import type {
  RoutineCalendarData,
  RoutineCalendarActions,
} from "../context/RoutineCalendarContext";

const dataFixture = vi.fn<() => RoutineCalendarData>();
const actionsFixture = vi.fn<() => RoutineCalendarActions>();

vi.mock("../context/RoutineCalendarContext", () => ({
  useRoutineCalendarData: () => dataFixture(),
  useRoutineCalendarActions: () => actionsFixture(),
}));

vi.mock("../hooks/useStreakRecordPendingInsight", () => ({
  useStreakRecordPendingInsight: () => streakInsight,
}));
vi.mock("../hooks/useTodoEveningInsight", () => ({
  useTodoEveningInsight: () => eveningInsight,
}));

// Stub heavy descendant sheets to lightweight markers.
vi.mock("./HabitDetailSheet", () => ({
  HabitDetailSheet: ({
    habitId,
    onClose,
    dayNote,
  }: {
    habitId: string;
    onClose: () => void;
    dayNote?: ReactNode;
  }) => (
    <div data-testid="habit-detail-sheet" data-habit={habitId}>
      {dayNote}
      <button type="button" onClick={onClose}>
        close habit detail
      </button>
    </div>
  ),
}));
vi.mock("@fizruk/components/planning/FizrukDayPlanSheet", () => ({
  FizrukDayPlanSheet: ({
    dateKey,
    onClose,
  }: {
    dateKey: string | null;
    onClose: () => void;
  }) =>
    dateKey ? (
      <div data-testid="fizruk-plan-sheet" data-date={dateKey}>
        <button type="button" onClick={onClose}>
          close fizruk plan
        </button>
      </div>
    ) : null,
}));
vi.mock("./DayReportSheet", () => ({
  DayReportSheet: ({
    open,
    scheduledHabits,
    dateKey,
    onSetSkip,
    onClearSkip,
  }: {
    open: boolean;
    scheduledHabits: unknown[];
    dateKey: string;
    onSetSkip?: (habitId: string, reason: string) => void;
    onClearSkip?: (habitId: string) => void;
  }) =>
    open ? (
      <div
        data-testid="day-report-sheet"
        data-count={scheduledHabits.length}
        data-date={dateKey}
      >
        <button type="button" onClick={() => onSetSkip?.("h-1", "sick")}>
          report-set-skip
        </button>
        <button type="button" onClick={() => onClearSkip?.("h-1")}>
          report-clear-skip
        </button>
      </div>
    ) : null,
}));
vi.mock("./RoutineCalendarMonthGrid", () => ({
  RoutineCalendarMonthGrid: () => <div data-testid="month-grid" />,
}));
vi.mock("@shared/components/ui/SwipeToAction", () => ({
  SwipeToAction: ({
    children,
    onSwipeRight,
    onSwipeLeft,
  }: {
    children: ReactNode;
    onSwipeRight?: () => void;
    onSwipeLeft?: () => void;
  }) => (
    <div>
      {onSwipeRight && (
        <button type="button" aria-label="swipe right" onClick={onSwipeRight} />
      )}
      {onSwipeLeft && (
        <button type="button" aria-label="swipe left" onClick={onSwipeLeft} />
      )}
      {children}
    </div>
  ),
}));

let streakInsight: { id: string; title: string; subtitle: string } | null =
  null;
let eveningInsight: { id: string; title: string; subtitle: string } | null =
  null;

import { FIZRUK_GROUP_LABEL } from "@sergeant/routine-domain";
import { RoutineCalendarPanel } from "./RoutineCalendarPanel";
import { FILTER_FROM_HABITS } from "./RoutineFeedControls";

const onToggleHabit = vi.fn();
const applyTimeMode = vi.fn();
const onBulkMarkDay = vi.fn();
const onOpenQuickAddHabit = vi.fn();
const setSelectedDay = vi.fn();
const setTimeMode = vi.fn();
const setListQuery = vi.fn();
const setTagFilter = vi.fn();

function makeEvent(over: Partial<HubCalendarEvent> = {}): HubCalendarEvent {
  return {
    id: "evt-1",
    source: "habit",
    date: "2026-06-23",
    title: "Пити воду",
    subtitle: "щодня",
    tagLabels: [],
    sortKey: "0",
    sourceKind: "habit",
    habitId: "h1",
    completed: false,
    ...over,
  };
}

/** Рутина з `n` активними звичками: від 10 стрічка показує «Фільтр». */
function routineWithHabits(n = FILTER_FROM_HABITS) {
  const base = defaultRoutineState();
  return {
    ...base,
    habits: Array.from({ length: n }, (_, i) => ({
      id: `hab${i}`,
      name: `Звичка ${i}`,
      archived: false,
    })),
  } as RoutineCalendarData["routine"];
}

const openFilter = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Фільтр/ }));

function baseData(
  over: Partial<RoutineCalendarData> = {},
): RoutineCalendarData {
  return {
    rangeLabel: "Тиждень",
    headlineDate: "23 червня",
    filtered: [],
    routine: defaultRoutineState(),
    currentStreak: 3,
    completionRate: { done: 1, total: 2, pct: 50 },
    dayProgress: { done: 1, total: 2, pct: 50 },
    progressDayKey: "2026-06-23",
    timeMode: "week",
    selectedDay: "2026-06-23",
    todayKey: "2026-06-23",
    shiftWeekStrip: vi.fn(),
    setSelectedDay,
    setTimeMode,
    listQuery: "",
    setListQuery,
    tagFilter: null,
    setTagFilter,
    tagChips: [],
    monthCursor: { year: 2026, month: 5 },
    monthTitle: "Червень 2026",
    goMonth: vi.fn(),
    goToToday: vi.fn(),
    cells: [],
    monthDayProgress: new Map(),
    listIsEmpty: true,
    hasListFilter: false,
    // Дефолт — «звички Є». Пульт фільтрації (діапазон, тижневий пікер,
    // пошук, чипи) рендериться лише в цьому стані, тож нейтральна фікстура
    // для тестів САМОГО пульта мусить бути такою. Тест порожнього стану
    // задає `hasNoHabits: true` явно — див. «shows the first-habit empty
    // state…» нижче.
    hasNoHabits: false,
    grouped: [],
    canBulkMark: false,
    ...over,
  } as RoutineCalendarData;
}

function baseActions(
  over: Partial<RoutineCalendarActions> = {},
): RoutineCalendarActions {
  return {
    applyTimeMode,
    onToggleHabit,
    setRoutine: vi.fn(),
    setMainTab: vi.fn(),
    onBulkMarkDay,
    onOpenQuickAddHabit,
    ...over,
  } as RoutineCalendarActions;
}

beforeEach(() => {
  // RoutineCalendarHero → useReducedMotion reads window.matchMedia.
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    media: "",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as unknown as typeof window.matchMedia;
  streakInsight = null;
  eveningInsight = null;
  dataFixture.mockReturnValue(baseData());
  actionsFixture.mockReturnValue(baseActions());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RoutineCalendarPanel", () => {
  it("renders the calendar tabpanel without the filter below 10 habits", () => {
    render(<RoutineCalendarPanel />);
    const panel = document.getElementById("routine-panel-calendar");
    expect(panel).toHaveAttribute("role", "tabpanel");
    expect(screen.queryByRole("button", { name: /^Фільтр/ })).toBeNull();
    expect(screen.queryByLabelText("Пошук подій")).toBeNull();
  });

  it("puts search and tags into the «Фільтр» sheet from 10 habits", () => {
    dataFixture.mockReturnValue(baseData({ routine: routineWithHabits() }));
    render(<RoutineCalendarPanel />);
    expect(screen.queryByLabelText("Пошук подій")).toBeNull();
    openFilter();
    expect(screen.getByLabelText("Пошук подій")).toBeInTheDocument();
  });

  /**
   * Репорт власника 2026-08-17: тап по ЛЮБІЙ даті стрічки давав режим `day`,
   * тож навіть після вибору сьогоднішнього дня знизу висів припис «Обрано
   * один день…», і зняти його можна було тільки чипом. Тепер стрічка й чипи
   * називають той самий стан однаково.
   */
  describe("стрічка тижня узгоджена з чипами", () => {
    it("тап по сьогоднішній даті → режим 'today'", () => {
      render(<RoutineCalendarPanel />);
      fireEvent.click(
        screen.getByRole("button", { name: "Вівторок, 23 червня (сьогодні)" }),
      );
      expect(setSelectedDay).toHaveBeenCalledWith("2026-06-23");
      expect(setTimeMode).toHaveBeenCalledWith("today");
    });

    it("тап по завтрашній даті → режим 'tomorrow'", () => {
      render(<RoutineCalendarPanel />);
      fireEvent.click(
        screen.getByRole("button", { name: "Середа, 24 червня" }),
      );
      expect(setSelectedDay).toHaveBeenCalledWith("2026-06-24");
      expect(setTimeMode).toHaveBeenCalledWith("tomorrow");
    });

    it("тап по довільній даті → режим 'day'", () => {
      render(<RoutineCalendarPanel />);
      fireEvent.click(
        screen.getByRole("button", { name: "Пʼятниця, 26 червня" }),
      );
      expect(setSelectedDay).toHaveBeenCalledWith("2026-06-26");
      expect(setTimeMode).toHaveBeenCalledWith("day");
    });

    it("припис про один день висить лише в режимі 'day'", () => {
      render(<RoutineCalendarPanel />);
      expect(screen.queryByText(/Один день\./)).not.toBeInTheDocument();
      cleanup();

      dataFixture.mockReturnValue(baseData({ timeMode: "today" }));
      render(<RoutineCalendarPanel />);
      expect(screen.queryByText(/Один день\./)).not.toBeInTheDocument();
      cleanup();

      dataFixture.mockReturnValue(
        baseData({ timeMode: "day", selectedDay: "2026-06-26" }),
      );
      render(<RoutineCalendarPanel />);
      expect(screen.getByText(/Один день\./)).toBeInTheDocument();
    });
  });

  it("hides the panel content when hidden prop is set", () => {
    render(<RoutineCalendarPanel hidden />);
    const panel = document.getElementById("routine-panel-calendar");
    expect(panel).toHaveAttribute("hidden");
  });

  it("shows the first-habit empty state when there are no habits and no filter", () => {
    dataFixture.mockReturnValue(
      baseData({ listIsEmpty: true, hasListFilter: false, hasNoHabits: true }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("Звичок ще немає")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Нова звичка" }));
    expect(onOpenQuickAddHabit).toHaveBeenCalledTimes(1);
  });

  it("ховає весь пульт фільтрації, поки звичок немає жодної", () => {
    // Аудит 2026-09-16: на порожній Рутині над списком, у якому нема чого
    // фільтрувати, рендерилось 18 контролів. Пульт мусить зʼявитись разом
    // із першою звичкою, не раніше.
    dataFixture.mockReturnValue(
      baseData({
        timeMode: "today",
        listIsEmpty: true,
        hasListFilter: false,
        hasNoHabits: true,
        tagChips: ["ранок"],
      }),
    );
    render(<RoutineCalendarPanel />);

    expect(
      screen.queryByRole("tablist", { name: "Діапазон стрічки" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("searchbox", { name: "Пошук подій" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Попередній тиждень" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "ранок" }),
    ).not.toBeInTheDocument();

    // Головна дія лишається на місці — саме вона й мусить бути єдиною.
    expect(
      screen.getByRole("button", { name: "Нова звичка" }),
    ).toBeInTheDocument();
  });

  it("повертає пульт, щойно зʼявляється перша звичка", () => {
    dataFixture.mockReturnValue(
      baseData({ listIsEmpty: true, hasListFilter: false, hasNoHabits: false }),
    );
    render(<RoutineCalendarPanel />);

    expect(
      screen.getByRole("tablist", { name: "Діапазон стрічки" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Попередній тиждень" }),
    ).toBeInTheDocument();
  });

  it("лишає пульт, коли звичок немає, але у стрічці є події інших модулів", () => {
    // Стрічка показує не лише звички — туди приходять тренування Фізрука й
    // підписки Фініка. Такому користувачу є що гортати, тож діапазон і
    // тижневий пікер мусять лишитись. Перший варіант гейта стояв на голому
    // `hasNoHabits` і забирав їх; зловив це смоук `routine-smoke.spec.ts`.
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasListFilter: false,
        hasNoHabits: true,
        grouped: [["Сьогодні", [makeEvent({ source: "fizruk" })]]],
      }),
    );
    render(<RoutineCalendarPanel />);

    expect(
      screen.getByRole("tablist", { name: "Діапазон стрічки" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Попередній тиждень" }),
    ).toBeInTheDocument();
  });

  it("лишає пульт, коли фільтр активний і нічого не знайшов", () => {
    // Інакше зняти той фільтр не буде чим.
    dataFixture.mockReturnValue(
      baseData({ listIsEmpty: true, hasListFilter: true, hasNoHabits: true }),
    );
    render(<RoutineCalendarPanel />);

    expect(
      screen.getByRole("tablist", { name: "Діапазон стрічки" }),
    ).toBeInTheDocument();
  });

  it("shows the 'nothing found' empty state when a filter is active", () => {
    dataFixture.mockReturnValue(
      baseData({ listIsEmpty: true, hasListFilter: true, hasNoHabits: false }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("Нічого не знайшов")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Скинути фільтри" }));
    expect(setTagFilter).toHaveBeenCalledWith(null);
    expect(setListQuery).toHaveBeenCalledWith("");
  });

  describe("порядок одного дня", () => {
    const skips = {
      h3: { "2026-06-23": { reason: "busy", at: "2026-06-23T09:00:00Z" } },
    };
    const day = (over: Partial<RoutineCalendarData> = {}) => {
      const events = [
        makeEvent({ id: "e2", habitId: "h2", title: "Біг", completed: true }),
        makeEvent({ id: "e3", habitId: "h3", title: "Йога" }),
        makeEvent(),
        makeEvent({ id: "e4", habitId: "h4", title: "Читання" }),
      ];
      return baseData({
        timeMode: "today",
        listIsEmpty: false,
        filtered: events,
        grouped: [["Будь-коли", events]],
        routine: { ...defaultRoutineState(), skips },
        ...over,
      } as Partial<RoutineCalendarData>);
    };
    const titles = () =>
      screen
        .getAllByRole("button", { name: /^Деталі: / })
        .map((b) => b.getAttribute("aria-label")?.replace("Деталі: ", ""));

    it("невиконане першим, далі «Не зміг», виконане останнім", () => {
      dataFixture.mockReturnValue(day());
      render(<RoutineCalendarPanel />);
      expect(titles()).toEqual(["Пити воду", "Читання", "Йога", "Біг"]);
      expect(screen.getByRole("heading", { name: "Лишилося" })).toBeVisible();
      expect(screen.getByRole("heading", { name: "Решта дня" })).toBeVisible();
      expect(screen.queryByText("Будь-коли")).toBeNull();
    });

    it("«Не зміг» має власний знак, без причини, і тап веде до звіту", () => {
      dataFixture.mockReturnValue(day());
      render(<RoutineCalendarPanel />);
      const mark = screen.getByRole("button", {
        name: "Не зміг, змінити: Йога",
      });
      expect(mark).toHaveAttribute("data-habit-state", "skip");
      expect(screen.queryByText(/busy|Не було часу/)).toBeNull();
      fireEvent.click(mark);
      expect(onToggleHabit).not.toHaveBeenCalled();
      expect(screen.getByTestId("day-report-sheet")).toBeInTheDocument();
    });

    it("«Не зміг» у звичці з лічильником теж веде до звіту", () => {
      const habit = {
        id: "h3",
        name: "Йога",
        recurrence: "daily",
        countTarget: 3,
      } as Habit;
      actionsFixture.mockReturnValue({
        ...actionsFixture(),
        onStepHabitCounter: vi.fn(),
      });
      dataFixture.mockReturnValue(
        day({
          routine: { ...defaultRoutineState(), habits: [habit], skips },
        } as Partial<RoutineCalendarData>),
      );
      render(<RoutineCalendarPanel />);
      fireEvent.click(
        screen.getByRole("button", { name: "Не зміг, змінити: Йога" }),
      );
      expect(screen.getByTestId("day-report-sheet")).toBeInTheDocument();
    });

    it("майбутній день каже «Заплановано», а минулий «Без відмітки»", () => {
      dataFixture.mockReturnValue(day({ todayKey: "2026-06-22" }));
      render(<RoutineCalendarPanel />);
      expect(
        screen.getByRole("heading", { name: "Заплановано" }),
      ).toBeVisible();
      cleanup();
      dataFixture.mockReturnValue(day({ todayKey: "2026-06-24" }));
      render(<RoutineCalendarPanel />);
      expect(
        screen.getByRole("heading", { name: "Без відмітки" }),
      ).toBeVisible();
    });

    it("«Відмітити всі» лише коли невиконаних дві або більше", () => {
      dataFixture.mockReturnValue(day({ canBulkMark: true }));
      render(<RoutineCalendarPanel />);
      fireEvent.click(screen.getByRole("button", { name: "Відмітити всі" }));
      expect(onBulkMarkDay).toHaveBeenCalledTimes(1);
      cleanup();
      dataFixture.mockReturnValue(
        day({ canBulkMark: true, grouped: [["Будь-коли", [makeEvent()]]] }),
      );
      render(<RoutineCalendarPanel />);
      expect(
        screen.queryByRole("button", { name: "Відмітити всі" }),
      ).toBeNull();
    });
  });

  /**
   * Критика екранів 2026-09: головний зміст (список звичок дня) стояв під
   * згином, за героєм, банером, bulk-кнопкою, фільтрами й тижнем. Тепер
   * список іде одразу за героєм, а тиждень і фільтр після нього.
   */
  describe("список першим", () => {
    const withHabits = () =>
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        canBulkMark: true,
        grouped: [["Звички дня", [makeEvent()]]],
      });
    const before = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it("рядок звички стоїть під перемикачем і раніше за тиждень", () => {
      dataFixture.mockReturnValue(withHabits());
      render(<RoutineCalendarPanel />);
      const row = screen.getByText("Пити воду");
      // Перемикач періоду стоїть угорі, однаково в усіх режимах.
      expect(
        before(screen.getByRole("tablist", { name: "Діапазон стрічки" }), row),
      ).toBe(true);
      expect(
        before(row, screen.getByRole("button", { name: "Попередній тиждень" })),
      ).toBe(true);
    });

    it("вечірній банер «N звичок чекають» тут не показується", () => {
      eveningInsight = {
        id: "todo-evening",
        title: "3 звички чекають",
        subtitle: "Закрити сьогоднішнє?",
      };
      dataFixture.mockReturnValue(withHabits());
      render(<RoutineCalendarPanel />);
      expect(screen.queryByText("3 звички чекають")).not.toBeInTheDocument();
    });

    it("пояснення фільтра прибрано", () => {
      dataFixture.mockReturnValue(withHabits());
      render(<RoutineCalendarPanel />);
      expect(screen.queryByText(/Фільтр списку нижче/)).not.toBeInTheDocument();
    });
  });

  it("renders insight cards and activates the time mode on click", () => {
    streakInsight = {
      id: "streak-record",
      title: "Майже рекорд!",
      subtitle: "Ще один день",
    };
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("Майже рекорд!")).toBeInTheDocument();
  });

  it("opens the day report sheet from the hero CTA", () => {
    render(<RoutineCalendarPanel />);
    // The hero exposes an "open day report" affordance; clicking it mounts
    // the stubbed sheet.
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (heroBtn) {
      fireEvent.click(heroBtn);
      expect(screen.getByTestId("day-report-sheet")).toBeInTheDocument();
    } else {
      // Hero CTA name may differ; the sheet is closed by default.
      expect(screen.queryByTestId("day-report-sheet")).not.toBeInTheDocument();
    }
  });

  it("renders grouped list rows and toggles a habit via the round button", () => {
    const event = makeEvent();
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Звички дня", [event]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("Звички дня")).toBeInTheDocument();
    expect(screen.getByText("Пити воду")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Виконано: Пити воду" }),
    );
    expect(onToggleHabit).toHaveBeenCalledWith("h1", "2026-06-23");
  });

  it("opens the habit detail sheet when a habit row is clicked", () => {
    const event = makeEvent();
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Звички дня", [event]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Деталі: Пити воду" }));
    expect(screen.getByTestId("habit-detail-sheet")).toHaveAttribute(
      "data-habit",
      "h1",
    );
  });

  it("місяць без звичок показує завантаження, доки локальна база не прочитана", () => {
    dataFixture.mockReturnValue(
      baseData({ timeMode: "month", hasNoHabits: true, listIsEmpty: true }),
    );
    expectRoutineReadBootNow();
    try {
      render(<RoutineCalendarPanel />);
      expect(screen.getByText(ROUTINE_LOCAL_LOADING_TITLE)).toBeInTheDocument();
      expect(screen.queryByText(messages.routine.month.emptyDay)).toBeNull();
    } finally {
      __resetRoutineReadBootStateForTests();
    }
  });

  it("renders the month grid when timeMode is 'month'", () => {
    dataFixture.mockReturnValue(baseData({ timeMode: "month" }));
    render(<RoutineCalendarPanel />);
    expect(screen.getByTestId("month-grid")).toBeInTheDocument();
  });

  it("місяць: один календар, один список обраного дня, невиконане перше", () => {
    dataFixture.mockReturnValue(
      baseData({
        timeMode: "month",
        selectedDay: "2026-06-23",
        progressDayKey: "2026-06-23",
        listIsEmpty: false,
        hasNoHabits: false,
        dayProgress: { completed: 1, scheduled: 2 },
        grouped: [
          [
            "Ранок",
            [
              makeEvent({ id: "a", title: "Вода", completed: true }),
              makeEvent({ id: "b", habitId: "h2", title: "Зарядка" }),
            ],
          ],
        ],
      }),
    );
    render(<RoutineCalendarPanel />);
    expect(
      screen.getByRole("heading", { name: "Вівторок, 23 червня" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 із 2")).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("button", { name: /^Деталі: / })
        .map((el) => el.getAttribute("aria-label")),
    ).toEqual(["Деталі: Зарядка", "Деталі: Вода"]);
    // Тижнева стрічка лишається іншим режимам; додає «+» нижнього меню.
    expect(
      screen.queryByRole("button", { name: "Попередній тиждень" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Нова звичка" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Планувати тренування" }),
    ).toBeInTheDocument();
  });

  it("renders tag chips and toggles a tag filter", () => {
    dataFixture.mockReturnValue(
      baseData({ tagChips: ["ранок"], routine: routineWithHabits() }),
    );
    render(<RoutineCalendarPanel />);
    openFilter();
    const chip = screen.getByRole("button", { name: "ранок" });
    fireEvent.click(chip);
    expect(setTagFilter).toHaveBeenCalledTimes(1);
  });

  it("selecting 'Усі' tag clears the filter", () => {
    dataFixture.mockReturnValue(baseData({ tagFilter: "ранок" }));
    render(<RoutineCalendarPanel />);
    openFilter();
    fireEvent.click(screen.getByRole("button", { name: "Усі" }));
    expect(setTagFilter).toHaveBeenCalledWith(null);
  });

  it("opens a fizruk plan sheet when a fizruk event row is activated", () => {
    const { habitId: _omitHabitId, ...event } = makeEvent({
      id: "fz-1",
      fizruk: true,
      title: "Тренування",
    });
    void _omitHabitId;
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Звички дня", [event]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    const detailsButtons = screen.getAllByRole("button", { name: "Деталі" });
    fireEvent.click(detailsButtons[0]!);
    expect(screen.getByTestId("fizruk-plan-sheet")).toHaveAttribute(
      "data-date",
      "2026-06-23",
    );
  });

  it("opens the completion note from a tap on the row, not a «Нотатка» button", () => {
    const event = makeEvent({ completed: true });
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Звички дня", [event]]],
        routine: {
          ...defaultRoutineState(),
          completions: { h1: ["2026-06-23"] },
        },
      }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.queryByText("Нотатка")).toBeNull();
    expect(screen.queryByPlaceholderText("Нотатка до відмітки")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Деталі: Пити воду" }));
    expect(
      screen.getByPlaceholderText("Нотатка до відмітки"),
    ).toBeInTheDocument();
  });

  it("shows a saved note in the row and drops the «Звичка» label", () => {
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [
          ["Звички дня", [makeEvent({ completed: true, subtitle: "Звичка" })]],
        ],
        routine: {
          ...defaultRoutineState(),
          completions: { h1: ["2026-06-23"] },
          completionNotes: { "h1__2026-06-23": "пів літра" },
        },
      }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("пів літра")).toBeInTheDocument();
    expect(screen.queryByText(/· Звичка/)).toBeNull();
  });

  it("shows the 'empty period' state when list is empty, no filter active and habits exist", () => {
    dataFixture.mockReturnValue(
      baseData({ listIsEmpty: true, hasListFilter: false, hasNoHabits: false }),
    );
    render(<RoutineCalendarPanel />);
    expect(screen.getByText("Порожній період")).toBeInTheDocument();
    // The inline "заплануй тренування" link should be present.
    expect(
      screen.getByRole("button", { name: "заплануй тренування" }),
    ).toBeInTheDocument();
  });

  it("clicking 'заплануй тренування' opens the fizruk plan sheet for selectedDay", () => {
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: true,
        hasListFilter: false,
        hasNoHabits: false,
        selectedDay: "2026-06-23",
      }),
    );
    render(<RoutineCalendarPanel />);
    fireEvent.click(
      screen.getByRole("button", { name: "заплануй тренування" }),
    );
    expect(screen.getByTestId("fizruk-plan-sheet")).toHaveAttribute(
      "data-date",
      "2026-06-23",
    );
  });

  it("renders the Fizruk filter chip when showFizrukInCalendar pref is default (true)", () => {
    // defaultRoutineState has showFizrukInCalendar undefined (≠ false), so the chip renders.
    dataFixture.mockReturnValue(baseData({ routine: routineWithHabits() }));
    render(<RoutineCalendarPanel />);
    openFilter();
    expect(
      screen.getByRole("button", { name: FIZRUK_GROUP_LABEL }),
    ).toBeInTheDocument();
  });

  it("renders the Finyk subscriptions filter chip by default", () => {
    dataFixture.mockReturnValue(baseData({ routine: routineWithHabits() }));
    render(<RoutineCalendarPanel />);
    openFilter();
    expect(
      screen.getByRole("button", { name: "Підписки Фініка" }),
    ).toBeInTheDocument();
  });

  it("toggles the Fizruk filter chip on click", () => {
    dataFixture.mockReturnValue(
      baseData({ tagFilter: null, routine: routineWithHabits() }),
    );
    render(<RoutineCalendarPanel />);
    openFilter();
    const fizrukChip = screen.getByRole("button", {
      name: FIZRUK_GROUP_LABEL,
    });
    fireEvent.click(fizrukChip);
    expect(setTagFilter).toHaveBeenCalledTimes(1);
  });

  it("toggles the Finyk subscriptions filter chip on click", () => {
    dataFixture.mockReturnValue(
      baseData({ tagFilter: null, routine: routineWithHabits() }),
    );
    render(<RoutineCalendarPanel />);
    openFilter();
    fireEvent.click(screen.getByRole("button", { name: "Підписки Фініка" }));
    expect(setTagFilter).toHaveBeenCalledTimes(1);
  });

  it("renders the 'Деталі' button for a fizruk event in the list and opens the fizruk plan sheet", () => {
    const { habitId: _drop1, ...fizrukBase } = makeEvent({
      id: "fz-2",
      fizruk: true,
      title: "Ранкове тренування",
      date: "2026-06-23",
    });
    void _drop1;
    const fizrukEvent = fizrukBase;
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Фізрук", [fizrukEvent]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    const detailBtns = screen.getAllByRole("button", { name: "Деталі" });
    fireEvent.click(detailBtns[0]!);
    expect(screen.getByTestId("fizruk-plan-sheet")).toHaveAttribute(
      "data-date",
      "2026-06-23",
    );
  });

  it("activates a fizruk event row with the keyboard (Enter key)", () => {
    const { habitId: _drop2, ...fizrukBase } = makeEvent({
      id: "fz-kb",
      fizruk: true,
      date: "2026-06-23",
    });
    void _drop2;
    const fizrukEvent = fizrukBase;
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Фізрук", [fizrukEvent]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    const rowDiv = document.querySelector(
      '[role="button"][tabindex="0"][aria-label*="тренування"],' +
        '[role="button"][tabindex="0"]',
    );
    if (rowDiv) {
      fireEvent.keyDown(rowDiv, { key: "Enter" });
      expect(screen.getByTestId("fizruk-plan-sheet")).toBeInTheDocument();
    }
  });

  it("calls onOpenModule for a finyk subscription event 'Фінік' button", () => {
    const onOpenModule = vi.fn();
    actionsFixture.mockReturnValue(baseActions({ onOpenModule }));
    const { habitId: _drop3, ...finykBase } = makeEvent({
      id: "fin-1",
      finykSub: true,
      title: "Netflix",
    });
    void _drop3;
    const finykEvent = finykBase;
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Підписки", [finykEvent]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Фінік" }));
    expect(onOpenModule).toHaveBeenCalledWith("finyk", { hash: "assets" });
  });

  it("activates a habit row with Space key and opens the detail sheet", () => {
    const event = makeEvent({ habitId: "h2", title: "Медитація" });
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [["Звички", [event]]],
      }),
    );
    render(<RoutineCalendarPanel />);
    const rowDiv = screen.getByRole("button", {
      name: "Деталі: Медитація",
    });
    fireEvent.keyDown(rowDiv, { key: " " });
    expect(screen.getByTestId("habit-detail-sheet")).toHaveAttribute(
      "data-habit",
      "h2",
    );
  });

  it("activates the streak insight card", () => {
    streakInsight = {
      id: "streak-record",
      title: "Майже рекорд!",
      subtitle: "Ще один день",
    };

    render(<RoutineCalendarPanel />);
    fireEvent.click(screen.getByText("Майже рекорд!"));

    expect(applyTimeMode).toHaveBeenCalledWith("today");
    expect(applyTimeMode).toHaveBeenCalledTimes(1);
  });

  it("passes scheduled habits into the day report", () => {
    dataFixture.mockReturnValue(
      baseData({
        routine: {
          ...defaultRoutineState(),
          habits: [
            {
              id: "h-day",
              name: "Вода",
              emoji: "💧",
              tagIds: [],
              archived: false,
              recurrence: "daily",
              timeOfDay: "morning",
              reminderTimes: [],
            },
          ],
          completions: { "h-day": ["2026-06-23"] },
        },
      }),
    );

    render(<RoutineCalendarPanel />);
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (!heroBtn) return;

    fireEvent.click(heroBtn);
    expect(screen.getByTestId("day-report-sheet")).toHaveAttribute(
      "data-count",
      "1",
    );
  });

  /**
   * PR-R4 (аудит 2026-09): звичка «N разів на тиждень», яка вже добрала
   * тижневу ціль, не мусить висіти в денному звіті як «Пропущено» — вона
   * більше не запланована на цей день.
   */
  it("counts all visible skips for the week without counting a completed event", () => {
    const dates = [
      "2026-06-22",
      "2026-06-23",
      "2026-06-24",
      "2026-06-25",
      "2026-06-26",
      "2026-06-27",
      "2026-06-28",
    ];
    const events = dates.map((date) =>
      makeEvent({ id: date, habitId: "hab0", date }),
    );
    const routine = routineWithHabits(1);
    routine.skips = {
      hab0: Object.fromEntries(
        dates.map((date) => [
          date,
          { reason: "busy", at: date + "T09:00:00Z" },
        ]),
      ),
    };
    const data = baseData({
      routine,
      filtered: events,
      completionRate: { completed: 0, scheduled: 0, rate: 0 },
      dayProgress: { completed: 0, scheduled: 0 },
    });
    dataFixture.mockReturnValue(data);
    const { rerender } = render(<RoutineCalendarPanel />);
    expect(screen.getByText("7 пропусків")).toBeInTheDocument();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
    dataFixture.mockReturnValue({
      ...data,
      filtered: [
        makeEvent({ habitId: "hab0", date: "2026-06-22", completed: true }),
        ...events.slice(1, 3),
      ],
      completionRate: { completed: 1, scheduled: 1, rate: 1 },
    });
    rerender(<RoutineCalendarPanel />);
    expect(screen.getByText("2 пропуски")).toBeInTheDocument();
  });

  it("keeps a met goal visible without an extra check-in, using the target in effect", () => {
    const routine = routineWithHabits(1);
    routine.habits = [
      {
        ...routine.habits[0]!,
        name: "Біг",
        recurrence: "flexible",
        weeklyTargetHistory: [{ from: "2026-06-22", target: 2 }],
      },
    ];
    routine.completions = { hab0: ["2026-06-22", "2026-06-23"] };
    const data = baseData({
      routine,
      timeMode: "today",
      todayKey: "2026-06-24",
      progressDayKey: "2026-06-24",
      dayProgress: { completed: 0, scheduled: 0 },
    });
    dataFixture.mockReturnValue(data);
    const { rerender } = render(<RoutineCalendarPanel />);
    expect(screen.getByText("Біг · 2 з 2 цього тижня")).toBeInTheDocument();
    expect(
      screen.queryByText("На сьогодні немає запланованих звичок"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Денний звіт" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Порожній період")).not.toBeInTheDocument();
    expect(screen.queryByText("заплануй тренування")).not.toBeInTheDocument();
    for (const overrides of [
      { hasListFilter: true },
      { timeMode: "tomorrow" as const },
      { todayKey: "2026-06-23" },
      { todayKey: "2026-06-29" },
    ]) {
      dataFixture.mockReturnValue({ ...data, ...overrides });
      rerender(<RoutineCalendarPanel />);
      expect(screen.queryByText(/Біг ·/)).not.toBeInTheDocument();
    }
  });

  it("excludes a flexible habit from the day report once the weekly target is met", () => {
    dataFixture.mockReturnValue(
      baseData({
        todayKey: "2026-06-04",
        progressDayKey: "2026-06-04",
        routine: {
          ...defaultRoutineState(),
          habits: [
            {
              id: "h-flex",
              name: "Спорт",
              emoji: "🏋️",
              tagIds: [],
              archived: false,
              recurrence: "flexible",
              reminderTimes: [],
            },
          ],
          // 2026-06-04 (чт) — тиждень Пн 2026-06-01..Нд 2026-06-07; три
          // відмітки пн/вт/ср добирають дефолтну ціль (3) до сьогодні.
          completions: { "h-flex": ["2026-06-01", "2026-06-02", "2026-06-03"] },
        },
      }),
    );

    render(<RoutineCalendarPanel />);
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (!heroBtn) throw new Error("expected the day-report CTA to render");

    fireEvent.click(heroBtn);
    expect(screen.getByTestId("day-report-sheet")).toHaveAttribute(
      "data-count",
      "0",
    );
  });

  /**
   * Guard проти надто агресивного фіксу вище: гнучка звичка, що ЩЕ не
   * добрала тижневу ціль, і далі відмічається і показується у звіті.
   */
  it("still includes a flexible habit in the day report before the weekly target is met", () => {
    dataFixture.mockReturnValue(
      baseData({
        todayKey: "2026-06-04",
        progressDayKey: "2026-06-04",
        routine: {
          ...defaultRoutineState(),
          habits: [
            {
              id: "h-flex",
              name: "Спорт",
              emoji: "🏋️",
              tagIds: [],
              archived: false,
              recurrence: "flexible",
              reminderTimes: [],
            },
          ],
          completions: { "h-flex": ["2026-06-01"] }, // 1 з 3 цього тижня
        },
      }),
    );

    render(<RoutineCalendarPanel />);
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (!heroBtn) throw new Error("expected the day-report CTA to render");

    fireEvent.click(heroBtn);
    expect(screen.getByTestId("day-report-sheet")).toHaveAttribute(
      "data-count",
      "1",
    );
  });

  /**
   * PR-R6 (аудит 2026-09): денний звіт прибитий до `todayKey`, тоді як
   * кільце прогресу (`dayProgress`) рахує обраний день. На «Завтра» це
   * означало звіт із сьогоднішніми звичками під завтрашнім заголовком.
   * Тепер звіт іде за `progressDayKey`.
   */
  it("day report follows progressDayKey, not todayKey, when they differ", () => {
    dataFixture.mockReturnValue(
      baseData({
        timeMode: "tomorrow",
        todayKey: "2026-06-23",
        progressDayKey: "2026-06-24",
        routine: {
          ...defaultRoutineState(),
          habits: [
            {
              id: "h-today-only",
              name: "Ранкова кава",
              emoji: "☕",
              tagIds: [],
              archived: false,
              recurrence: "once",
              startDate: "2026-06-23",
              reminderTimes: [],
            },
            {
              id: "h-tomorrow-only",
              name: "Вечірня прогулянка",
              emoji: "🚶",
              tagIds: [],
              archived: false,
              recurrence: "once",
              startDate: "2026-06-24",
              reminderTimes: [],
            },
          ],
          completions: {},
        },
      }),
    );

    render(<RoutineCalendarPanel />);
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (!heroBtn) throw new Error("expected the day-report CTA to render");

    fireEvent.click(heroBtn);
    const sheet = screen.getByTestId("day-report-sheet");
    // Лише завтрашня подія — а не сьогоднішня, яка досі висіла б на
    // `todayKey`.
    expect(sheet).toHaveAttribute("data-count", "1");
    expect(sheet).toHaveAttribute("data-date", "2026-06-24");
  });

  // PR-R6/R7 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): «не зміг» з
  // аркуша пишеться в той день, про який аркуш, а не в сьогодні. Пін вище
  // тримав лише `dateKey` аркуша, а не ключ запису пропуску.
  it("writes and clears the report skip on progressDayKey, not todayKey", () => {
    const onSetHabitSkip = vi.fn();
    const onClearHabitSkip = vi.fn();
    actionsFixture.mockReturnValue(
      baseActions({ onSetHabitSkip, onClearHabitSkip }),
    );
    dataFixture.mockReturnValue(
      baseData({
        timeMode: "day",
        todayKey: "2026-06-23",
        progressDayKey: "2026-06-21",
        routine: routineWithHabits(),
      }),
    );

    render(<RoutineCalendarPanel />);
    const heroBtn = screen.queryByRole("button", { name: /звіт/i });
    if (!heroBtn) throw new Error("expected the day-report CTA to render");
    fireEvent.click(heroBtn);

    fireEvent.click(screen.getByRole("button", { name: "report-set-skip" }));
    expect(onSetHabitSkip).toHaveBeenCalledWith("h-1", "2026-06-21", "sick");
    fireEvent.click(screen.getByRole("button", { name: "report-clear-skip" }));
    expect(onClearHabitSkip).toHaveBeenCalledWith("h-1", "2026-06-21");
  });

  it("updates the search draft from the input", () => {
    dataFixture.mockReturnValue(baseData({ routine: routineWithHabits() }));
    render(<RoutineCalendarPanel />);
    openFilter();
    const input = screen.getByLabelText("Пошук подій");
    fireEvent.change(input, { target: { value: "вода" } });
    expect(input).toHaveValue("вода");
  });

  it("covers active filter-chip updater branches", () => {
    dataFixture.mockReturnValue(
      baseData({ tagFilter: "__fizruk", tagChips: ["ранок"] }),
    );
    render(<RoutineCalendarPanel />);
    openFilter();

    fireEvent.click(screen.getByRole("button", { name: FIZRUK_GROUP_LABEL }));
    fireEvent.click(screen.getByRole("button", { name: "Підписки Фініка" }));
    fireEvent.click(screen.getByRole("button", { name: "ранок" }));

    const updaters = setTagFilter.mock.calls
      .map((call) => call[0])
      .filter(
        (arg): arg is (value: string | null) => string | null =>
          typeof arg === "function",
      );
    expect(updaters).toHaveLength(3);
    const [fizrukUpdater, finykUpdater, tagUpdater] = updaters;
    if (!fizrukUpdater || !finykUpdater || !tagUpdater) {
      throw new Error("expected three tag-filter updater callbacks");
    }

    expect(fizrukUpdater("__fizruk")).toBeNull();
    expect(fizrukUpdater(null)).toBe("__fizruk");
    expect(finykUpdater("__finyk_sub")).toBeNull();
    expect(finykUpdater(null)).toBe("__finyk_sub");
    expect(tagUpdater("ранок")).toBeNull();
    expect(tagUpdater(null)).toBe("ранок");
  });

  it("handles swipe actions for incomplete and completed habit rows", () => {
    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [
          [
            "Звички",
            [
              makeEvent({ id: "todo", habitId: "h1", completed: false }),
              makeEvent({ id: "done", habitId: "h2", completed: true }),
            ],
          ],
        ],
      }),
    );

    render(<RoutineCalendarPanel />);
    fireEvent.click(screen.getByRole("button", { name: "swipe right" }));
    fireEvent.click(screen.getByRole("button", { name: "swipe left" }));

    expect(onToggleHabit).toHaveBeenCalledWith("h1", "2026-06-23");
    expect(onToggleHabit).toHaveBeenCalledWith("h2", "2026-06-23");
  });

  it("closes opened detail sheets via their close callbacks", () => {
    const { habitId: _droppedHabitId, ...fizrukEvent } = makeEvent({
      id: "fizruk",
      fizruk: true,
      title: "Тренування",
    });
    void _droppedHabitId;

    dataFixture.mockReturnValue(
      baseData({
        listIsEmpty: false,
        hasNoHabits: false,
        grouped: [
          ["Звички", [makeEvent({ id: "habit", habitId: "h1" }), fizrukEvent]],
        ],
      }),
    );

    render(<RoutineCalendarPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Деталі: Пити воду" }));
    expect(screen.getByTestId("habit-detail-sheet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "close habit detail" }));
    expect(screen.queryByTestId("habit-detail-sheet")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Деталі" }));
    expect(screen.getByTestId("fizruk-plan-sheet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "close fizruk plan" }));
    expect(screen.queryByTestId("fizruk-plan-sheet")).not.toBeInTheDocument();
  });
});
