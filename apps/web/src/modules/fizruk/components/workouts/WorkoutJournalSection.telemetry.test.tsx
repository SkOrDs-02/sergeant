// @vitest-environment jsdom
/**
 * Телеметрія петель цінності (Хвиля 2) для завершення тренування.
 *
 * `fizruk_workout_finished` — половина «дію зроблено» модуля fizruk.
 * У payload лише counts і прапорці: назв вправ і нотаток там немає і бути
 * не має (Hard Rule #21 — `scrubPII` чистить за іменами ключів, тож
 * `nameUk` у події не був би вирізаний).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({ trackEvent: vi.fn() }));

vi.mock("../../../../core/observability/analytics", () => ({
  trackEvent: mocks.trackEvent,
  ANALYTICS_EVENTS: { FIZRUK_WORKOUT_FINISHED: "fizruk_workout_finished" },
}));
vi.mock("../session/SessionView", () => ({
  SessionView: ({ onFinishClick }: { onFinishClick: () => void }) => (
    <button type="button" data-testid="finish-btn" onClick={onFinishClick}>
      Завершити
    </button>
  ),
}));
vi.mock("../workouts/WorkoutSummaryView", () => ({
  WorkoutSummaryView: () => <div data-testid="summary-view" />,
}));

import { ToastProvider } from "@shared/hooks/useToast";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain/domain";
import {
  markSignalShown,
  resetSignalAttribution,
} from "../../../../core/observability/valueSignalAttribution";
import { WorkoutJournalSection } from "./WorkoutJournalSection";

/** «Завершити» → підтвердження «Завершити зараз?» → «Завершити» (Фз-2). */
function confirmFinish() {
  fireEvent.click(screen.getByTestId("finish-btn"));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Завершити",
    }),
  );
}

/** Порожнє тренування: завершення лишається кнопкою «Все одно завершити». */
function confirmFinishEmpty() {
  fireEvent.click(screen.getByTestId("finish-btn"));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Все одно завершити",
    }),
  );
}

function strengthItem(sets: number): WorkoutItem {
  return {
    id: `i-${sets}`,
    exerciseId: "bench",
    nameUk: "Жим лежачи",
    primaryGroup: "chest",
    musclesPrimary: [],
    musclesSecondary: [],
    type: "strength",
    sets: Array.from({ length: sets }, (_, i) => ({
      id: `s-${i}`,
      reps: 8,
      weightKg: 40,
    })) as WorkoutItem["sets"],
  };
}

/**
 * A strength item whose `sets` array mixes real (non-zero) rows with
 * untouched `{weightKg: 0, reps: 0}` rows — the shape a set editor leaves
 * behind when a row was added but never filled in.
 */
function itemWithSets(
  sets: Array<{ reps: number; weightKg: number }>,
): WorkoutItem {
  return {
    id: `i-mixed-${sets.length}`,
    exerciseId: "squat",
    nameUk: "Присідання",
    primaryGroup: "legs",
    musclesPrimary: [],
    musclesSecondary: [],
    type: "strength",
    sets: sets.map((s, i) => ({ id: `s-${i}`, ...s })) as WorkoutItem["sets"],
  };
}

function baseProps(overrides: Record<string, unknown> = {}) {
  const active: Workout = {
    id: "w-active",
    startedAt: new Date(Date.now() - 3600_000).toISOString(),
    endedAt: null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    ...((overrides["activeWorkout"] as Partial<Workout>) ?? {}),
  };
  return {
    activeWorkout: active,
    activeDuration: "00:42",
    onOpenItem: vi.fn(),
    onAddExercise: vi.fn(),
    recBy: {},
    injurySites: new Set<never>(),
    lastByExerciseId: {},
    setRestTimer: vi.fn(),
    updateWorkout: vi.fn(),
    updateItem: vi.fn(),
    removeItem: vi.fn(),
    setFinishFlash: vi.fn(),
    endWorkout: vi.fn(() => active),
    summarizeWorkoutForFinish: vi.fn(() => ({
      durationSec: 1500,
      items: active.items.length,
      tonnageKg: 0,
    })),
    deleteWorkout: vi.fn(),
    onRepeatWorkout: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function finishCalls() {
  return mocks.trackEvent.mock.calls.filter(
    (c) => c[0] === "fizruk_workout_finished",
  );
}

/** Payload n-ної події. Кидає, якщо події не було — це і є асершен. */
function finishPayload(index = 0): Record<string, unknown> {
  const call = finishCalls()[index];
  if (!call) throw new Error(`fizruk_workout_finished #${index} не полетів`);
  return call[1] as Record<string, unknown>;
}

function renderSection(props: ReturnType<typeof baseProps>) {
  return render(
    <ToastProvider>
      <WorkoutJournalSection {...props} />
    </ToastProvider>,
  );
}

describe("WorkoutJournalSection — телеметрія завершення", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    resetSignalAttribution();
    sessionStorage.clear();
  });

  it("емітить fizruk_workout_finished з counts і атрибуцією", () => {
    const props = baseProps({
      activeWorkout: { items: [strengthItem(3), strengthItem(2)] },
    });
    renderSection(props);

    confirmFinish();

    expect(finishCalls()).toHaveLength(1);
    expect(finishPayload()).toEqual({
      items: 2,
      sets: 5,
      has_sets: true,
      duration_min: 25,
      after_signal: false,
      ms_since_signal: null,
      signal: null,
    });
  });

  it("порожнє тренування їде з has_sets=false, а не мовчки зникає", () => {
    const props = baseProps();
    renderSection(props);

    confirmFinishEmpty();

    expect(finishPayload()).toMatchObject({ items: 0, has_sets: false });
  });

  it("re-entry-guard: подвійний клік дає рівно одну подію", () => {
    const props = baseProps({
      activeWorkout: { items: [strengthItem(1)] },
    });
    renderSection(props);

    fireEvent.click(screen.getByTestId("finish-btn"));
    fireEvent.click(screen.getByTestId("finish-btn"));
    const confirm = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Завершити" },
    );
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(finishCalls()).toHaveLength(1);
  });

  // 02-A: an already-ended workout renders the read-only summary, not the
  // editable panel — there is no "Завершити" button reachable at all, so
  // no click can (re-)emit the finish event.
  it("уже завершене тренування рендерить лише summary — без finish-btn і без події", () => {
    const props = baseProps({
      activeWorkout: {
        endedAt: new Date("2025-01-01T11:00:00Z").toISOString(),
      },
    });
    renderSection(props);

    expect(screen.getByTestId("summary-view")).toBeTruthy();
    expect(screen.queryByTestId("finish-btn")).toBeNull();
    expect(finishCalls()).toHaveLength(0);
  });

  it("дописує атрибуцію показаного fizruk-сигналу", () => {
    markSignalShown({ signal: "fizruk-rest-day-overdue", module: "fizruk" });
    const props = baseProps({ activeWorkout: { items: [strengthItem(1)] } });
    renderSection(props);

    confirmFinish();

    expect(finishPayload()).toMatchObject({
      after_signal: true,
      signal: "fizruk-rest-day-overdue",
    });
  });

  it("порожні сети (weightKg:0, reps:0) не рахуються — sets/has_sets узгоджені з журналом", () => {
    // Raw `sets.length` across items would be 4 (3 + 1); the canonical
    // `computeWorkoutSetCount` criterion (weightKg > 0 || reps > 0) counts
    // only 2 — this is the exact bug from the live audit: the event
    // showed `sets: 3` while the journal showed «1 сетів» for the same
    // session.
    const props = baseProps({
      activeWorkout: {
        items: [
          itemWithSets([
            { reps: 8, weightKg: 60 },
            { reps: 0, weightKg: 0 }, // untouched row — must not count
            { reps: 0, weightKg: 0 }, // untouched row — must not count
          ]),
          itemWithSets([{ reps: 5, weightKg: 40 }]),
        ],
      },
    });
    renderSection(props);

    confirmFinish();

    expect(finishPayload()).toMatchObject({ sets: 2, has_sets: true });
  });

  it("тренування лише з порожніми сетами дає has_sets=false", () => {
    const props = baseProps({
      activeWorkout: {
        items: [
          itemWithSets([
            { reps: 0, weightKg: 0 },
            { reps: 0, weightKg: 0 },
          ]),
        ],
      },
    });
    renderSection(props);

    confirmFinishEmpty();

    expect(finishPayload()).toMatchObject({ sets: 0, has_sets: false });
  });

  it("у payload немає назв вправ і нотаток (Hard Rule #21)", () => {
    const props = baseProps({
      activeWorkout: { items: [strengthItem(1)], note: "секретна нотатка" },
    });
    renderSection(props);

    confirmFinish();

    const payload = JSON.stringify(finishPayload());
    expect(payload).not.toContain("Жим");
    expect(payload).not.toContain("секретна");
  });
});
