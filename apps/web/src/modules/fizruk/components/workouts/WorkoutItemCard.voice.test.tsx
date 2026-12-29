// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";

const parseWorkoutSetSpeech = vi.fn();

vi.mock("@sergeant/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sergeant/shared")>();
  return {
    ...actual,
    parseWorkoutSetSpeech: (transcript: string) =>
      parseWorkoutSetSpeech(transcript),
  };
});

vi.mock("@shared/components/ui/VoiceMicButton", () => ({
  VoiceMicButton: ({
    onResult,
  }: {
    onResult: (transcript: string) => void;
  }) => (
    <div data-testid="voice-mic">
      <button type="button" onClick={() => onResult("valid set")}>
        voice-valid
      </button>
      <button type="button" onClick={() => onResult("empty set")}>
        voice-empty
      </button>
    </div>
  ),
}));

import { WorkoutItemCard } from "./WorkoutItemCard";

const updateItem = vi.fn();
const setRestTimer = vi.fn();

function makeItem(overrides: Partial<WorkoutItem> = {}): WorkoutItem {
  return {
    id: "it-1",
    exerciseId: "bench",
    nameUk: "Жим лежачи",
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets: [{ weightKg: 50, reps: 8 }],
    ...overrides,
  } as WorkoutItem;
}

function makeWorkout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: "2026-06-22T10:00:00Z",
    endedAt: null,
    note: "",
    items: [],
    groups: [],
    ...overrides,
  } as Workout;
}

function renderCard(
  overrides: Partial<React.ComponentProps<typeof WorkoutItemCard>> = {},
) {
  return render(
    <MemoryRouter initialEntries={["/fizruk/workouts"]}>
      <WorkoutItemCard
        it={overrides.it ?? makeItem()}
        activeWorkout={overrides.activeWorkout ?? makeWorkout()}
        group={overrides.group ?? null}
        isReadOnly={overrides.isReadOnly ?? false}
        lastByExerciseId={{}}
        recBy={{}}
        injurySites={new Set<never>()}
        updateItem={updateItem}
        setRestTimer={setRestTimer}
        getDefaultForGroup={() => 90}
        onDeleteSet={vi.fn()}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WorkoutItemCard voice set entry", () => {
  it("appends a parsed voice set and starts rest timer", () => {
    parseWorkoutSetSpeech.mockReturnValue({ weight: 80, reps: 6, sets: null });
    renderCard();

    fireEvent.click(screen.getByText("voice-valid"));

    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 80, reps: 6, done: true },
      ],
    });
    expect(setRestTimer).toHaveBeenCalledWith({
      remaining: 90,
      total: 90,
      endsAt: expect.any(Number),
    });
  });

  // Назва тесту була «ignores empty voice parses» — і саме це й було
  // проблемою: код ІГНОРУВАВ, тобто виходив мовчки. Людина говорила,
  // бачила чип із розпізнаним текстом, а далі не з'являлось ні сету, ні
  // пояснення. Невидимий збій ще й пояснює, чому польових скарг на голос
  // не було: скаржитись не було на що конкретне.
  it("не додає сет на порожній розбір — і КАЖЕ про це", () => {
    parseWorkoutSetSpeech.mockReturnValue({
      weight: null,
      reps: null,
      sets: null,
    });
    renderCard();

    fireEvent.click(screen.getByText("voice-empty"));

    expect(updateItem).not.toHaveBeenCalled();
    expect(setRestTimer).not.toHaveBeenCalled();
    // Роль `alert` обовʼязкова: повідомлення зʼявляється у відповідь на
    // дію, і без неї скрінрідер про нього не дізнається.
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Не розчув");
  });

  it("вдалий розбір прибирає попереднє повідомлення", () => {
    parseWorkoutSetSpeech.mockReturnValue({
      weight: null,
      reps: null,
      sets: null,
    });
    renderCard();
    fireEvent.click(screen.getByText("voice-empty"));
    expect(screen.getByRole("alert")).toBeTruthy();

    parseWorkoutSetSpeech.mockReturnValue({ weight: 80, reps: 8, sets: null });
    fireEvent.click(screen.getByText("voice-valid"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Сесійний режим 2026-09: у суперсеті відпочинок іде після ОСТАННЬОГО
  // учасника кола (`restSecAfterCheck`), тож не-останній member таймер
  // не стартує.
  it("does not start rest timer for a non-last superset member", () => {
    parseWorkoutSetSpeech.mockReturnValue({
      weight: null,
      reps: 12,
      sets: null,
    });
    renderCard({
      group: {
        id: "g1",
        type: "superset",
        itemIds: ["it-1", "it-2"],
        restSec: 60,
      },
    });

    fireEvent.click(screen.getByText("voice-valid"));

    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 0, reps: 12, done: true },
      ],
    });
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("covers empty input values for strength, time, and distance fields", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText("Вага в кілограмах"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Кількість повторень"), {
      target: { value: "" },
    });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 0, reps: 8 }],
    });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 50, reps: 0 }],
    });

    cleanup();
    renderCard({ it: makeItem({ type: "time", durationSec: 90, sets: [] }) });
    fireEvent.change(screen.getByLabelText("Тривалість, секунди"), {
      target: { value: "" },
    });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { durationSec: 60 });

    cleanup();
    renderCard({
      it: makeItem({
        type: "distance",
        distanceM: 1000,
        durationSec: 300,
        sets: [],
      }),
    });
    fireEvent.change(screen.getByLabelText("Дистанція в кілометрах"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Тривалість, хвилини"), {
      target: { value: "" },
    });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { distanceM: 0 });
    // 300 с = 5 хв 0 с; стерті хвилини лишають 0.
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { durationSec: 0 });
  });

  it("D2: «80 кг» без повторів не додає підхід і не стартує відпочинок", () => {
    parseWorkoutSetSpeech.mockReturnValue({
      weight: 80,
      reps: null,
      sets: null,
    });
    renderCard();
    fireEvent.click(screen.getByText("voice-valid"));
    expect(updateItem).not.toHaveBeenCalled();
    expect(setRestTimer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Не розчув");
  });

  it("D2: «3 підходи по 10» дає три підходи, відпочинок стартує раз", () => {
    parseWorkoutSetSpeech.mockReturnValue({ weight: 60, reps: 10, sets: 3 });
    renderCard({ it: makeItem({ sets: [] }) });
    fireEvent.click(screen.getByText("voice-valid"));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 60, reps: 10, done: true },
        { weightKg: 60, reps: 10, done: true },
        { weightKg: 60, reps: 10, done: true },
      ],
    });
    expect(setRestTimer).toHaveBeenCalledTimes(1);
  });

  it("D2: порожній плановий рядок заповнюється, а не дописується в кінець", () => {
    parseWorkoutSetSpeech.mockReturnValue({ weight: 70, reps: 5, sets: null });
    renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0, done: false }] }),
    });
    fireEvent.click(screen.getByText("voice-valid"));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 70, reps: 5, done: true }],
    });
  });
});

describe("Голосовий ввід зі справжнім розбором тексту", () => {
  it.each(["жим три підходи по 82,5 кг", "жим три підходи по 80 фунтів"])(
    "не записує вагу як повтори та не запускає відпочинок: %s",
    async (spoken) => {
      const shared =
        await vi.importActual<typeof import("@sergeant/shared")>(
          "@sergeant/shared",
        );
      parseWorkoutSetSpeech.mockImplementationOnce(() =>
        shared.parseWorkoutSetSpeech(spoken),
      );
      renderCard();
      fireEvent.click(screen.getByText("voice-valid"));
      expect(updateItem).not.toHaveBeenCalled();
      expect(setRestTimer).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("Не розчув");
    },
  );
  it("записує три підходи по 82,5 кг на 8 та один раз запускає відпочинок", async () => {
    const shared =
      await vi.importActual<typeof import("@sergeant/shared")>(
        "@sergeant/shared",
      );
    parseWorkoutSetSpeech.mockImplementationOnce(() =>
      shared.parseWorkoutSetSpeech("жим три підходи по 82,5 кг на 8"),
    );
    renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0, done: false }] }),
    });
    fireEvent.click(screen.getByText("voice-valid"));
    expect(updateItem).toHaveBeenCalledTimes(1);
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: Array.from({ length: 3 }, () => ({
        weightKg: 82.5,
        reps: 8,
        done: true,
      })),
    });
    expect(setRestTimer).toHaveBeenCalledTimes(1);
  });
});
