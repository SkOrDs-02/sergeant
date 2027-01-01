// @vitest-environment jsdom
/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * `WorkoutHistoryList` — extracted from `WorkoutJournalSection.tsx` as
 * part of the 03-A history-route split. Covers: empty state, row
 * navigation (replaces the old local-selection toggle), badge variants
 * (now just ended/active — the "one active workout" invariant means a
 * non-ended row is never ambiguous), swipe-to-delete gating, and the
 * virtualized row-height estimate (migrated from
 * `WorkoutJournalSection.rowHeight.test.tsx`).
 */
import { coreMessages } from "@shared/i18n/uk.core";
import {
  markFirstPullPending,
  noteFirstPullFailure,
  __resetInitialPullStateForTests,
} from "../../../../core/syncEngine/initialPullState";
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import type { Workout, WorkoutSet } from "@sergeant/fizruk-domain/domain";
import { ToastProvider } from "@shared/hooks/useToast";
import { PROGRAM_CATALOGUE } from "@sergeant/fizruk-domain/domain";
import { buildQuickLogWorkout } from "../../lib/quickLogWorkout";

const virtualListSpy = vi.fn();

vi.mock("@shared/components/ui/VirtualList", () => ({
  VirtualList: (props: {
    items: unknown[];
    scrollElement?: HTMLElement;
    height?: number;
    style?: { maxHeight?: number };
    estimateSize: number | ((index: number) => number);
    children: (item: unknown, index: number) => React.ReactNode;
  }) => {
    virtualListSpy({
      scrollElement: props.scrollElement,
      height: props.height,
      maxHeight: props.style?.maxHeight,
      estimateSize: props.estimateSize,
    });
    return (
      <div data-testid="virtual-list">
        {props.items.map((item, i) => (
          <div key={i}>{props.children(item, i)}</div>
        ))}
      </div>
    );
  },
}));

vi.mock("@shared/components/ui/SwipeToAction", () => ({
  SwipeToAction: ({
    children,
    onSwipeLeft,
    rightLabel,
  }: {
    children: React.ReactNode;
    onSwipeLeft?: () => void;
    rightLabel?: string;
  }) => (
    <div data-testid="swipe-wrapper">
      {children}
      {onSwipeLeft && (
        <button type="button" data-testid="swipe-delete" onClick={onSwipeLeft}>
          {rightLabel ?? "Видалити"}
        </button>
      )}
    </div>
  ),
}));

import { WorkoutHistoryList } from "./WorkoutHistoryList";

function renderWithToast(ui: React.ReactElement) {
  return render(<ToastProvider>{ui}</ToastProvider>);
}

function makeWorkout(override: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: new Date("2025-03-10T10:00:00Z").toISOString(),
    endedAt: null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    ...override,
  };
}

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    workouts: [],
    deleteWorkout: vi.fn(),
    restoreWorkout: vi.fn(),
    onOpenWorkout: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  cleanup();
  virtualListSpy.mockClear();
});

afterEach(() => {
  cleanup();
  __resetInitialPullStateForTests();
  vi.restoreAllMocks();
});

describe("WorkoutHistoryList – empty state", () => {
  it.each(["loading", "failed", "idle"])(
    "shows the dated empty state only after first pull (%s)",
    (phase) => {
      if (phase !== "idle") markFirstPullPending();
      if (phase === "failed") noteFirstPullFailure(0);
      renderWithToast(<WorkoutHistoryList {...baseProps()} singleDay />);
      const copy = coreMessages.firstCloudPull;
      if (phase === "idle") {
        expect(screen.getByText("За цей день тренувань немає.")).toBeVisible();
      } else {
        expect(screen.queryByText("За цей день тренувань немає.")).toBeNull();
        expect(
          screen.getByText(
            phase === "loading" ? copy.loadingTitle : copy.failedTitle,
          ),
        ).toBeVisible();
      }
    },
  );
  it("shows the empty state and routes its action to the workout start surface", () => {
    const onStartWorkout = vi.fn();
    renderWithToast(<WorkoutHistoryList {...baseProps({ onStartWorkout })} />);
    expect(screen.getByText(/поки немає тренувань/i)).toBeTruthy();
    expect(screen.getByText("Завершених тренувань ще немає.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Почати тренування" }));
    expect(onStartWorkout).toHaveBeenCalledTimes(1);
  });
});

describe("WorkoutHistoryList – row navigation", () => {
  it("navigates to the routed single-workout view on row click", () => {
    const onOpenWorkout = vi.fn();
    const w = makeWorkout({ id: "w-row" });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [w], onOpenWorkout })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Активне/ }));
    expect(onOpenWorkout).toHaveBeenCalledWith("w-row");
  });
});

describe("WorkoutHistoryList – badge variants", () => {
  it("завершене тренування без бейджа: так виглядає звичайний запис", () => {
    const ended = makeWorkout({
      id: "w-ended",
      endedAt: new Date().toISOString(),
    });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [ended] })} />,
    );
    expect(screen.queryByText("Завершене")).toBeNull();
    expect(screen.queryByText("Активне")).toBeNull();
  });

  it("shows Активне badge for any non-ended workout (single-active invariant)", () => {
    const active = makeWorkout({ id: "w-active" });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [active] })} />,
    );
    expect(screen.getByText("Активне")).toBeTruthy();
  });

  it("позначає легкий запис (канон §8, 2026-09-15)", () => {
    // «+20 відтискань» одним підходом за пів хвилини — на дні є, серію не
    // рухає; без позначки цей запис і півторагодинне тренування виглядали б
    // в історії однаково.
    const started = new Date("2025-03-10T10:00:00Z");
    const light = makeWorkout({
      id: "w-light",
      startedAt: started.toISOString(),
      endedAt: new Date(started.getTime() + 40_000).toISOString(),
      items: [
        {
          id: "i1",
          exerciseId: "pushup",
          nameUk: "Віджимання від підлоги",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [{ weightKg: 0, reps: 20 }],
        },
      ],
    });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [light] })} />,
    );
    expect(screen.getByText("легке")).toBeTruthy();
  });

  it("повноцінне тренування позначки «легке» не має", () => {
    const started = new Date("2025-03-10T10:00:00Z");
    const full = makeWorkout({
      id: "w-full",
      startedAt: started.toISOString(),
      endedAt: new Date(started.getTime() + 45 * 60_000).toISOString(),
      items: [
        {
          id: "i1",
          exerciseId: "bench",
          nameUk: "Жим",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength" as const,
          sets: [
            { weightKg: 60, reps: 5, done: true },
            { weightKg: 60, reps: 5, done: true },
            { weightKg: 60, reps: 5, done: true },
          ],
        },
      ],
    });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [full] })} />,
    );
    expect(screen.queryByText("легке")).toBeNull();
  });

  it("число вправ — як плитка підсумку: «1 з 2 вправ», коли друга без зарахованого підходу (2026-11-19)", () => {
    const item = (id: string, reps: number) => ({
      id,
      exerciseId: id,
      nameUk: id,
      primaryGroup: "chest",
      musclesPrimary: [],
      musclesSecondary: [],
      type: "strength" as const,
      sets: [{ weightKg: 60, reps }],
    });
    const partial = makeWorkout({
      id: "w-partial",
      endedAt: new Date().toISOString(),
      items: [item("a", 8), item("b", 0)],
    });
    const done = makeWorkout({
      id: "w-done",
      endedAt: new Date().toISOString(),
      items: [item("a", 8), item("b", 6)],
    });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [partial, done] })} />,
    );
    expect(screen.getByText(/1 з 2 вправ/)).toBeTruthy();
    expect(screen.getByText(/· 2 вправи/)).toBeTruthy();
  });

  it("shows workout note when present", () => {
    const noted = makeWorkout({ id: "w-note", note: "Важке тренування" });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [noted] })} />,
    );
    expect(screen.getByText("Важке тренування")).toBeTruthy();
  });
});

const strengthItem = (id: string, nameUk: string, sets: WorkoutSet[]) => ({
  id,
  exerciseId: id,
  nameUk,
  primaryGroup: "chest",
  musclesPrimary: [],
  musclesSecondary: [],
  type: "strength" as const,
  sets,
});

describe("WorkoutHistoryList – рядок, за яким тренування розрізнити (F3)", () => {
  const started = new Date("2025-03-10T10:00:00Z");
  const ended = (min: number) =>
    new Date(started.getTime() + min * 60_000).toISOString();

  it("повторена вправа не дає «та ще 1»", () => {
    const w = makeWorkout({
      id: "w-repeat",
      startedAt: started.toISOString(),
      endedAt: ended(20),
      items: [
        strengthItem("bench", "Жим лежачи", [{ weightKg: 80, reps: 8 }]),
        strengthItem("bench2", "Жим лежачи", [{ weightKg: 70, reps: 8 }]),
      ],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText("Жим лежачи")).toBeTruthy();
    expect(screen.queryByText(/та ще/)).toBeNull();
  });

  it("назва за першою вправою, дата, вправи й підходи під нею, тривалість праворуч", () => {
    const w = makeWorkout({
      id: "w-named",
      startedAt: started.toISOString(),
      endedAt: ended(45),
      items: [
        strengthItem("bench", "Жим лежачи", [
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 8 },
        ]),
        strengthItem("row", "Тяга блока", [{ weightKg: 50, reps: 10 }]),
        strengthItem("fly", "Розведення", [{ weightKg: 10, reps: 12 }]),
      ],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText("Жим лежачи та ще 2")).toBeTruthy();
    const meta = screen.getByText(/^10 березня/).textContent;
    expect(meta).toContain("3 вправи");
    expect(meta).toContain("4 підходи");
    expect(screen.getByText("45 хв")).toBeTruthy();
  });

  it("обʼєму «кг×повт» у рядку немає: він у самому записі", () => {
    const w = makeWorkout({
      id: "w-vol",
      startedAt: started.toISOString(),
      endedAt: ended(45),
      items: [strengthItem("bench", "Жим", [{ weightKg: 80, reps: 8 }])],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.queryByText(/кг×повт/)).toBeNull();
  });

  it("кардіо: тривалість, дистанція й темп замість підходів", () => {
    const w = makeWorkout({
      id: "w-run",
      startedAt: started.toISOString(),
      endedAt: ended(30),
      items: [
        {
          id: "run",
          exerciseId: "run",
          nameUk: "Біг",
          primaryGroup: "cardio",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "distance" as const,
          measure: "distance_time",
          sets: [{ weightKg: 0, reps: 0, durationSec: 1650, distanceM: 5000 }],
        },
      ],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText("30 хв")).toBeTruthy();
    const second = screen.getByText(/5\sкм/);
    expect(second.textContent).toContain("5:30 хв/км");
    expect(second.textContent).not.toMatch(/підход|вправ/);
  });

  it("«Заняття й час» називається назвою заняття, без підходів", () => {
    const w = makeWorkout({
      id: "w-act",
      startedAt: started.toISOString(),
      endedAt: ended(40),
      items: [
        {
          id: "a1",
          exerciseId: "activity:yoga",
          nameUk: "Йога",
          primaryGroup: "full_body",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "time" as const,
          durationSec: 2400,
        },
      ],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText("Йога")).toBeTruthy();
    expect(screen.getByText("40 хв")).toBeTruthy();
    expect(screen.queryByText(/підход|вправ/)).toBeNull();
  });

  it("«Швидкий запис» розпізнається за формою запису", () => {
    const w = buildQuickLogWorkout({
      exerciseId: "pushup",
      reps: 20,
      endedAt: ended(1),
    })!;
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText("Швидкий запис")).toBeTruthy();
  });

  it("звичайне тренування з однією вправою без ваги на 30 с не стає «Швидким записом»", () => {
    const w = makeWorkout({
      id: "w-plain",
      startedAt: started.toISOString(),
      endedAt: new Date(started.getTime() + 30_000).toISOString(),
      items: [
        strengthItem("pushup", "Віджимання", [{ weightKg: 0, reps: 15 }]),
      ],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.queryByText("Швидкий запис")).toBeNull();
    expect(screen.getByText("Віджимання")).toBeTruthy();
  });

  it("програмне тренування несе назву програми й сесії з каталогу", () => {
    const program = PROGRAM_CATALOGUE[0]!;
    const entry = program.schedule[0]!;
    const w = makeWorkout({
      id: "w-prog",
      endedAt: ended(50),
      programRef: { programId: program.id, slot: 0 },
      items: [strengthItem("bench", "Жим", [{ weightKg: 60, reps: 8 }])],
    });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.getByText(`${program.name} · ${entry.name}`)).toBeTruthy();
  });

  it("тренування без вправ має запасну назву, а не порожній заголовок", () => {
    renderWithToast(
      <WorkoutHistoryList
        {...baseProps({ workouts: [makeWorkout({ id: "w-empty" })] })}
      />,
    );
    expect(screen.getByText("Тренування")).toBeTruthy();
  });
});

describe("WorkoutHistoryList – тижні (F3)", () => {
  afterEach(() => vi.useRealTimers());

  it("показує рік минулого запису та тривалість поряд з довгою назвою", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 2, 9));
    const start = new Date(2025, 11, 30, 10);
    const name = "Силові вправи для спини та плечей";
    const session = makeWorkout({
      startedAt: start.toISOString(),
      endedAt: new Date(start.getTime() + 65 * 60_000).toISOString(),
      items: [strengthItem("row", name, [{ weightKg: 40, reps: 8 }])],
    });
    renderWithToast(
      <WorkoutHistoryList {...baseProps({ workouts: [session] })} singleDay />,
    );
    const row = screen.getByRole("button", { name: /Силові вправи/ });
    expect(row.textContent).toContain(name);
    expect(row.textContent).toContain("30 грудня 2025 р.");
    expect(row.textContent).toContain("1 год 5 хв");
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("підзаголовок «Цей тиждень · N з 2» над першим рядком тижня; минулі тижні з датою понеділка", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Середа 2025-03-12 за пристроєм; тиждень починається 10 бер.
    vi.setSystemTime(new Date(2025, 2, 12, 12, 0, 0));
    const full = (id: string, day: number) => {
      const start = new Date(2025, 2, day, 9, 0, 0);
      return makeWorkout({
        id,
        startedAt: start.toISOString(),
        endedAt: new Date(start.getTime() + 45 * 60_000).toISOString(),
        items: [
          strengthItem("bench", "Жим", [
            { weightKg: 60, reps: 5 },
            { weightKg: 60, reps: 5 },
            { weightKg: 60, reps: 5 },
          ]),
        ],
      });
    };
    renderWithToast(
      <WorkoutHistoryList
        {...baseProps({
          workouts: [full("a", 12), full("b", 10), full("c", 5)],
        })}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Цей тиждень · 2 з 2 тренувань" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Тиждень з 3 березня" }),
    ).toBeTruthy();
    // Підзаголовок один на тиждень, а не на кожен рядок.
    expect(screen.getAllByText(/^Цей тиждень/)).toHaveLength(1);
  });
});

describe("WorkoutHistoryList – swipe-to-delete", () => {
  it("calls deleteWorkout on swipe-left for an ended workout", () => {
    const deleteWorkout = vi.fn();
    const restoreWorkout = vi.fn();
    const w = makeWorkout({ id: "w-del", endedAt: new Date().toISOString() });
    renderWithToast(
      <WorkoutHistoryList
        {...baseProps({ workouts: [w], deleteWorkout, restoreWorkout })}
      />,
    );
    const deleteBtn = screen.getByTestId("swipe-delete");
    act(() => {
      fireEvent.click(deleteBtn);
    });
    expect(deleteWorkout).toHaveBeenCalledWith("w-del");
  });

  it("does NOT render swipe-delete for the (single) in-flight active workout", () => {
    const w = makeWorkout({ id: "w-active" });
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts: [w] })} />);
    expect(screen.queryByTestId("swipe-delete")).toBeNull();
  });
});

describe("WorkoutHistoryList – virtualized row height estimate", () => {
  it("не резервує висоту за оцінкою і не створює вкладеної прокрутки", () => {
    const workouts = [
      makeWorkout({ id: "w1" }),
      makeWorkout({ id: "w2" }),
      makeWorkout({ id: "w3" }),
    ];
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts })} />);

    expect(virtualListSpy).toHaveBeenCalledTimes(1);
    const call = virtualListSpy.mock.calls[0]![0] as {
      height: number | undefined;
      maxHeight: number;
      estimateSize: (index: number) => number;
    };
    // Висота не задається сумою оцінок (порожній відступ під списком):
    // список прокручується разом зі сторінкою.
    expect(call.height).toBeUndefined();
    expect(call.maxHeight).toBeUndefined();
    expect(call.estimateSize(0)).toBe(110);
    expect(call.estimateSize(1)).toBe(64);
    expect(call.estimateSize(2)).toBe(64);
  });

  it("збільшує оцінку рядка з нотаткою й тижневим заголовком", () => {
    const workouts = [
      makeWorkout({ id: "w1" }), // без нотатки: 64 + заголовок тижня
      makeWorkout({ id: "w2", note: "Важке тренування, боліли плечі" }), // 64 + 36 нотатка
    ];
    renderWithToast(<WorkoutHistoryList {...baseProps({ workouts })} />);

    const call = virtualListSpy.mock.calls[0]![0] as {
      estimateSize: (index: number) => number;
    };
    expect(call.estimateSize(0)).toBe(110);
    expect(call.estimateSize(1)).toBe(100);
  });

  it("віртуалізує довгий список у вікні сторінки", () => {
    const scrollElement = document.createElement("div");
    const workouts = Array.from({ length: 60 }, (_, i) =>
      makeWorkout({ id: "w" + i }),
    );
    renderWithToast(
      <WorkoutHistoryList
        {...baseProps({ workouts })}
        scrollElement={scrollElement}
      />,
    );
    expect(virtualListSpy).toHaveBeenCalledWith(
      expect.objectContaining({ scrollElement, maxHeight: undefined }),
    );
  });
});
