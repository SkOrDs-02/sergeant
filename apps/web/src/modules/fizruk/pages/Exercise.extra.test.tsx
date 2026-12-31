// @vitest-environment jsdom
/**
 * Extended Exercise-page tests covering the data-driven branches the
 * smoke test skipped: PR computation + new-PR banner, the next-set
 * suggestion, strength progression charts, cardio pace/distance charts,
 * the set-history list, and the load calculator.
 *
 * The catalog + workouts hooks are mocked with fixtures; charts and the
 * load calculator are stubbed to markers.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

vi.mock("../../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: () => null,
  bootstrapKvStore: () => Promise.resolve(),
}));

vi.mock("../components/ExerciseProgressChart", () => ({
  ExerciseProgressChart: ({ label, unit }: { label: string; unit: string }) => (
    <div data-testid="progress-chart" data-label={label} data-unit={unit} />
  ),
}));

vi.mock("../components/LoadCalculator", () => ({
  LoadCalculator: ({ oneRM }: { oneRM: number }) => (
    <div data-testid="load-calculator" data-one-rm={oneRM} />
  ),
}));

const useExerciseCatalog = vi.fn();
const useWorkouts = vi.fn();

vi.mock("../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: () => useExerciseCatalog(),
}));
vi.mock("../hooks/useWorkouts", () => ({
  useWorkouts: () => useWorkouts(),
}));

import { Exercise } from "./Exercise";

const onNavigate = vi.fn();

const CATALOG = {
  exercises: [
    {
      id: "bench",
      name: { uk: "Жим лежачи", en: "Bench Press" },
      primaryGroup: "chest",
      muscles: { primary: ["chest"], secondary: ["triceps"] },
    },
    {
      id: "plank",
      name: { uk: "Планка", en: "Plank" },
      primaryGroup: "core",
      measure: "time",
      muscles: { primary: ["core"], secondary: [] },
    },
    {
      id: "run",
      name: { uk: "Біг", en: "Run" },
      primaryGroup: "cardio",
      muscles: { primary: ["legs"] },
    },
  ],
  musclesUk: { chest: "Груди", triceps: "Трицепс", legs: "Ноги" },
};

/**
 * Дата «N днів тому» від реального «зараз».
 *
 * Фіксована дата тут більше не годиться: після Хвилі 4 сторінка знає про
 * старіння 1RM (канон `fizruk.md` §6), тож фікстура з жорстко вбитим
 * 2026-06-22 з часом сама б переїхала в режим повернення і зламала тест не
 * через регресію коду, а через календар.
 */
function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function strengthWorkout(id: string, startedAt: string, sets: unknown[]) {
  return {
    id,
    startedAt,
    items: [{ id: `${id}-it`, exerciseId: "bench", type: "strength", sets }],
  };
}

function cardioWorkout(
  id: string,
  startedAt: string,
  distanceM: number,
  durationSec: number,
) {
  return {
    id,
    startedAt,
    items: [
      {
        id: `${id}-it`,
        exerciseId: "run",
        type: "distance",
        distanceM,
        durationSec,
      },
    ],
  };
}

/** A time-only (planks, holds, …) exercise entry — `type: "time"`. */
function timeWorkout(id: string, startedAt: string, durationSec: number) {
  return {
    id,
    startedAt,
    items: [
      {
        id: `${id}-it`,
        exerciseId: "run",
        type: "time",
        durationSec,
      },
    ],
  };
}

function manyStrengthWorkouts(count: number) {
  return Array.from({ length: count }, (_, i) =>
    strengthWorkout(`w${i}`, daysAgoIso(count - i), [
      { weightKg: 100 + i, reps: 5 },
    ]),
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Exercise page — strength history", () => {
  it("computes a personal record and renders set history for a strength exercise", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w2", "2026-06-20T08:00:00Z", [
          { weightKg: 100, reps: 5 },
        ]),
        strengthWorkout("w1", "2026-06-10T08:00:00Z", [
          { weightKg: 80, reps: 8 },
        ]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.getByText("Найкращий результат")).toBeInTheDocument();
    // Strength progression charts render.
    expect(
      screen.getAllByTestId("progress-chart").length,
    ).toBeGreaterThanOrEqual(1);
    // Set-history rows show the weight×reps summary.
    expect(screen.getByText("Історія підходів")).toBeInTheDocument();
    expect(screen.getByText(/100×5/)).toBeInTheDocument();
  });

  // PR-Z3 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): тижневий обʼєм
  // вправи це сума вага × повтори, а графік підписував його «кг».
  it("labels the weekly volume chart in кг×повт, not кг", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", daysAgoIso(3), [{ weightKg: 100, reps: 5 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    const charts = screen.getAllByTestId("progress-chart");
    const volume = charts.find((el) => el.dataset["label"] === "Обʼєм");
    expect(volume?.dataset["unit"]).toBe("кг×повт");
    const oneRm = charts.find((el) => el.dataset["label"] === "1RM");
    expect(oneRm?.dataset["unit"]).toBe("кг");
  });

  it("shows the new-PR banner when the latest workout beats the prior best", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    // Dates are relative: a PR is suppressed once `aging.returnMode` kicks
    // in (stale peak or long layoff), so fixed past dates would age out of
    // the celebrating window.
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        // Latest workout has the highest 1RM → new PR.
        strengthWorkout("w2", daysAgoIso(2), [{ weightKg: 120, reps: 5 }]),
        strengthWorkout("w1", daysAgoIso(12), [{ weightKg: 80, reps: 8 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.getByText("Новий особистий рекорд")).toBeInTheDocument();
  });

  it("renders the load calculator when a 1RM exists", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", "2026-06-10T08:00:00Z", [
          { weightKg: 90, reps: 5 },
        ]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.getByTestId("load-calculator")).toBeInTheDocument();
  });

  it("offers a next-set suggestion card", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", "2026-06-10T08:00:00Z", [
          { weightKg: 90, reps: 5 },
        ]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.getByText("Наступного разу")).toBeInTheDocument();
  });
});

describe("Exercise page — старіння 1RM і повернення (канон §6)", () => {
  it("після довгої перерви калькулятор рахує від зниженого орієнтира, не від піка", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      // e1RM(100×1) = 100 (один повтор і є максимум); 28 днів порогу + 14 понад = −5% від піка.
      workouts: [
        strengthWorkout("w1", daysAgoIso(42), [{ weightKg: 100, reps: 1 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    const oneRm = Number(
      screen.getByTestId("load-calculator").getAttribute("data-one-rm"),
    );
    expect(oneRm).toBeCloseTo(100 * 0.95, 3);
    expect(screen.getByText("Рекорд застарів")).toBeInTheDocument();
  });

  it("у режимі повернення банер рекорду не показується", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        // Останнє тренування — найкраще, але воно було півтора місяця тому.
        strengthWorkout("w2", daysAgoIso(45), [{ weightKg: 120, reps: 5 }]),
        strengthWorkout("w1", daysAgoIso(80), [{ weightKg: 80, reps: 8 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.queryByText("Новий особистий рекорд")).toBeNull();
    expect(screen.getByText("Рекорд застарів")).toBeInTheDocument();
  });

  it("у режимі повернення «Наступного разу» не пропонує підвищення ваги", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", daysAgoIso(42), [{ weightKg: 60, reps: 10 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    // Без aging картка радила б 60×11 і «або 62,5×8».
    expect(screen.queryByText(/або/)).toBeNull();
  });

  it("незавершене повернення: зниження рахується від останнього підходу, не від піка (без другого зниження)", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        // Пік e1RM 140 (105×10), потім довга пауза і легка сесія 57×10.
        strengthWorkout("w2", daysAgoIso(3), [{ weightKg: 57, reps: 10 }]),
        strengthWorkout("w1", daysAgoIso(60), [{ weightKg: 105, reps: 10 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    const card = screen.getByText("Наступного разу").parentElement!;
    // Підказка в тренуванні для тієї ж вправи дає 57 кг; 52,5 було б
    // зниженням від піка, застосованим до вже легкої ваги вдруге.
    expect(card.textContent).toMatch(/Наступного разу57,0\s*кг/);
    expect(card.textContent).not.toContain("52,5");
  });

  it("підходи понад кеп Еплі не гасять підказку «Наступного разу»", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", daysAgoIso(3), [{ weightKg: 12.5, reps: 11 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(
      screen.queryByText("Заповни підходи, щоб зʼявилась рекомендація"),
    ).toBeNull();
  });

  it("свіжа вправа режим повернення не вмикає", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        strengthWorkout("w1", daysAgoIso(3), [{ weightKg: 100, reps: 1 }]),
      ],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.queryByText("Рекорд застарів")).toBeNull();
    expect(
      Number(screen.getByTestId("load-calculator").getAttribute("data-one-rm")),
    ).toBeCloseTo(100, 3);
  });
});

describe("Exercise page — cardio history", () => {
  it("renders pace + distance charts for a cardio exercise", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        cardioWorkout("c2", "2026-06-20T08:00:00Z", 5000, 1500),
        cardioWorkout("c1", "2026-06-10T08:00:00Z", 4000, 1300),
      ],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    const charts = screen.getAllByTestId("progress-chart");
    const labels = charts.map((c) => c.getAttribute("data-label"));
    expect(labels).toContain("Темп");
    expect(labels).toContain("Дистанція");
  });

  it("formats the cardio set-history row with pace + speed", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [cardioWorkout("c1", "2026-06-10T08:00:00Z", 5000, 1500)],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    // The history row carries a "· <pace> хв/км · <speed> км/год" summary.
    expect(screen.getByText(/км\/год/)).toBeInTheDocument();
  });
});

describe("Exercise page — картка рекорду за типом виміру", () => {
  it("дистанційна вправа: «Найбільша дистанція», без 1RM і слова «силових»", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        cardioWorkout("c2", "2026-06-20T08:00:00Z", 5000, 1500),
        cardioWorkout("c1", "2026-06-10T08:00:00Z", 8000, 2600),
      ],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    expect(screen.getByText("Найбільша дистанція")).toBeInTheDocument();
    expect(screen.queryByText("Найкращий результат")).toBeNull();
    expect(screen.queryByText(/силових/)).toBeNull();
    expect(screen.getByText(/^8\s*км/)).toBeInTheDocument();
  });

  it("вправа на час без записів: нейтральний порожній стан без «силових»", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({ loaded: true, workouts: [] });
    render(<Exercise exerciseId="plank" onNavigate={onNavigate} />);
    expect(screen.getByText("Найдовший час")).toBeInTheDocument();
    expect(screen.getByText("Немає записів часу")).toBeInTheDocument();
    expect(screen.queryByText(/силових/)).toBeNull();
  });

  it("вправа на час: найдовший ОДИН підхід, а не сума", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        {
          id: "t1",
          startedAt: "2026-06-10T08:00:00Z",
          items: [
            {
              id: "t1-it",
              exerciseId: "plank",
              type: "time",
              durationSec: 150,
              sets: [
                { weightKg: 0, reps: 0, durationSec: 50 },
                { weightKg: 0, reps: 0, durationSec: 100 },
              ],
            },
          ],
        },
      ],
    });
    render(<Exercise exerciseId="plank" onNavigate={onNavigate} />);
    expect(screen.getByText("Найдовший час")).toBeInTheDocument();
    // 100 с = 1:40; сума 150 с = 2:30 не має показуватись.
    expect(screen.getByText("1:40")).toBeInTheDocument();
    expect(screen.queryByText("2:30")).toBeNull();
  });
});

describe("Exercise page — рекорд: темп і повтори", () => {
  it("дистанція від 1 км із часом: показує і дистанцію, і найкращий темп", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [cardioWorkout("c1", "2026-06-10T08:00:00Z", 8000, 2640)],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    expect(screen.getByText(/^8\sкм$/)).toBeInTheDocument();
    // 2640 с / 8 км = 330 с/км = 5:30
    expect(screen.getByText(/Найкращий темп: 5:30\s\/км/)).toBeInTheDocument();
  });

  it("дистанція без часу: темпу немає", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [cardioWorkout("c1", "2026-06-10T08:00:00Z", 8000, 0)],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    expect(screen.queryByText(/Найкращий темп/)).toBeNull();
  });

  it("лише повтори: «Найбільше повторів» за один підхід", () => {
    useExerciseCatalog.mockReturnValue({
      ...CATALOG,
      exercises: [
        {
          id: "pushup",
          name: { uk: "Віджимання" },
          primaryGroup: "chest",
          measure: "reps",
          muscles: { primary: ["chest"] },
        },
      ],
    });
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        {
          id: "p1",
          startedAt: "2026-06-10T08:00:00Z",
          items: [
            {
              id: "p1-it",
              exerciseId: "pushup",
              type: "strength",
              measure: "reps",
              sets: [
                { weightKg: 0, reps: 20 },
                { weightKg: 0, reps: 25 },
              ],
            },
          ],
        },
      ],
    });
    render(<Exercise exerciseId="pushup" onNavigate={onNavigate} />);
    expect(screen.getByText("Найбільше повторів")).toBeInTheDocument();
    expect(screen.getByText(/^25\sповт\.$/)).toBeInTheDocument();
  });
});

// Defects #2/#3: the SQLite warm-cache flag (`useWorkouts().loaded`) gates
// the whole page so a cold boot never flashes a FINAL empty state that then
// gets replaced with real content once the cache warms up.
describe("Exercise page — loading state (defects #2, #3)", () => {
  it("відрізняє збій читання від відсутньої вправи", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: false,
      workouts: [],
      readFailed: true,
    });
    render(
      <Exercise exerciseId="unknown_exercise_xyz" onNavigate={onNavigate} />,
    );
    expect(screen.queryByText("Вправу не знайдено")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не вдалося відкрити журнал",
    );
  });

  it("renders a skeleton instead of 'Вправу не знайдено' while the cache is still warming up", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({ loaded: false, workouts: [] });
    render(
      <Exercise exerciseId="unknown_exercise_xyz" onNavigate={onNavigate} />,
    );
    expect(screen.queryByText("Вправу не знайдено")).toBeNull();
    expect(
      screen.getByRole("status", { name: /Завантаження вправи/i }),
    ).toBeInTheDocument();
  });

  it("renders a skeleton instead of the empty PR/history copy for a known exercise while the cache is still warming up", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({ loaded: false, workouts: [] });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(screen.queryByText("Немає силових підходів")).toBeNull();
    expect(screen.queryByText("Поки немає записів")).toBeNull();
    expect(
      screen.getByRole("status", { name: /Завантаження вправи/i }),
    ).toBeInTheDocument();
  });

  it("renders the real content once 'loaded' flips true", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({ loaded: true, workouts: [] });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
    expect(
      screen.queryByRole("status", { name: /Завантаження вправи/i }),
    ).toBeNull();
    expect(screen.getByText("Немає силових підходів")).toBeInTheDocument();
  });
});

describe("Exercise page — чому зросла вага", () => {
  function renderSets(sets: { weightKg: number; reps: number }[]) {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [strengthWorkout("w1", daysAgoIso(2), sets)],
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
  }

  it("називає найважчий підхід, навіть коли решта слабші", () => {
    renderSets([
      { weightKg: 40, reps: 12 },
      { weightKg: 40, reps: 5 },
    ]);
    expect(
      screen.getByText(
        /Минулого разу.*Верх діапазону 8-12 досягнуто, тож вага росте/,
      ),
    ).toHaveTextContent(/40\s*кг × 12\s*повт\./);
  });

  it("мовчить, коли росли повтори, а не вага", () => {
    renderSets([{ weightKg: 40, reps: 1 }]);
    expect(screen.queryByText(/вага росте/)).toBeNull();
    expect(screen.getByText(/зараз:/)).toBeInTheDocument();
  });
});

describe("Exercise page — історія підходів", () => {
  function renderHistory(count: number) {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: manyStrengthWorkouts(count),
    });
    render(<Exercise exerciseId="bench" onNavigate={onNavigate} />);
  }

  it("показує три останні записи, а решту за «Уся історія»", () => {
    renderHistory(25);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    const toggle = screen.getByRole("button", { name: "Уся історія · 25" });
    fireEvent.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(25);
    fireEvent.click(screen.getByRole("button", { name: "Лише останні" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("без кнопки, коли записів не більше трьох, і без позначки виду", () => {
    renderHistory(3);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /історія/i })).toBeNull();
    expect(screen.queryByText("силова")).toBeNull();
  });
});

// Defect #6: raw seconds ("1800 с") in the cardio/time set-history rows —
// `formatDurShort` from `@sergeant/fizruk-domain` humanises to "хв ... с".
describe("Exercise page — humanised duration in history rows (defect #6)", () => {
  it("formats a time-only entry's duration as '<m> хв <s> с' instead of raw seconds", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [timeWorkout("t1", "2026-06-10T08:00:00Z", 1800)],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    expect(screen.getByText("30 хв 0 с")).toBeInTheDocument();
    expect(screen.queryByText("1800 с")).toBeNull();
  });

  it("formats the distance entry's raw duration inside the summary line with formatDurShort", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [cardioWorkout("c1", "2026-06-10T08:00:00Z", 5000, 1800)],
    });
    render(<Exercise exerciseId="run" onNavigate={onNavigate} />);
    expect(screen.getByText(/5000 м за 30 хв 0 с/)).toBeInTheDocument();
  });
});

describe("Exercise page — заняття без картки рекорду", () => {
  it("activity:… не показує «Найдовший час»", () => {
    useExerciseCatalog.mockReturnValue(CATALOG);
    useWorkouts.mockReturnValue({
      loaded: true,
      workouts: [
        {
          id: "y1",
          startedAt: "2026-06-10T08:00:00Z",
          items: [
            {
              id: "y1-it",
              exerciseId: "activity:yoga",
              type: "time",
              nameUk: "Йога",
              durationSec: 3600,
            },
          ],
        },
      ],
    });
    render(<Exercise exerciseId="activity:yoga" onNavigate={onNavigate} />);
    expect(screen.queryByText("Найдовший час")).toBeNull();
  });
});
