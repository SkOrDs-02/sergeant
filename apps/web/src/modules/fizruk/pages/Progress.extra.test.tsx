// @vitest-environment jsdom
/**
 * Extra branch coverage for the Progress page (complements Progress.test.tsx).
 *
 * Targets the branches the smoke test leaves uncovered:
 *  - the weekly-volume card (renders only when a workout has ended);
 *  - weight / body-fat trend charts (≥2 non-null points);
 *  - the wellbeing chart (≥2 entries with energy/mood);
 *  - the fat-delta sign branch and the kg/% formatting;
 *  - the muscle-volume bars list (top-N aggregation);
 *  - the PR muscle-group filter chips (filter → narrowed list → reset),
 *    the global-rank medals, and PR-card navigation via onNavigate.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
} from "@testing-library/react";

vi.mock("../../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: () => null,
  bootstrapKvStore: () => Promise.resolve(),
}));

const useWorkouts = vi.fn();
const useMeasurements = vi.fn();
const useExerciseCatalog = vi.fn();

vi.mock("../hooks/useWorkouts", () => ({
  useWorkouts: () => useWorkouts(),
}));
vi.mock("../hooks/useMeasurements", () => ({
  useMeasurements: () => useMeasurements(),
}));
vi.mock("../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: () => useExerciseCatalog(),
}));

vi.mock("../components/MiniLineChart", () => ({
  MiniLineChart: (p: { metricLabel?: string }) => (
    <div data-testid="mini-line-chart">{p.metricLabel}</div>
  ),
}));
vi.mock("../components/WellbeingChart", () => ({
  WellbeingChart: () => <div data-testid="wellbeing-chart" />,
}));
import { Progress } from "./Progress";

const onNavigate = vi.fn();

function setHooks(opts: {
  workouts?: unknown[];
  entries?: unknown[];
  exercises?: unknown[];
  musclesUk?: Record<string, string>;
  primaryGroupsUk?: Record<string, string>;
  /** Defaults to `true` — most tests exercise the post-cache-warm page. */
  loaded?: boolean;
}) {
  useWorkouts.mockReturnValue({
    workouts: opts.workouts ?? [],
    loaded: opts.loaded ?? true,
  });
  useMeasurements.mockReturnValue({ entries: opts.entries ?? [] });
  useExerciseCatalog.mockReturnValue({
    exercises: opts.exercises ?? [],
    musclesUk: opts.musclesUk ?? {},
    // Мапа ГРУП (`chest` → «Груди») — окрема від мапи мʼязів; PR-борд і
    // бейдж групи читають саме її (QA 2026-08-23).
    primaryGroupsUk: opts.primaryGroupsUk ?? opts.musclesUk ?? {},
  });
}

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

function strengthWorkout(over: {
  id: string;
  daysAgo: number;
  exerciseId: string;
  primary: string[];
  weightKg: number;
  reps: number;
  ended?: boolean;
}) {
  const at = new Date(NOW - over.daysAgo * DAY).toISOString();
  return {
    id: over.id,
    startedAt: at,
    endedAt: over.ended === false ? null : at,
    items: [
      {
        id: `${over.id}-i`,
        exerciseId: over.exerciseId,
        type: "strength",
        musclesPrimary: over.primary,
        musclesSecondary: [],
        sets: [{ weightKg: over.weightKg, reps: over.reps }],
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

/** Графіки сховані в рядках: відкриваємо потрібний. */
const open = (name: RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("Progress page — charts & trends", () => {
  it.each(["timer", "focus"])(
    "змінює тиждень у відкритому графіку та матриці (%s)",
    (event) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 11, 27, 23, 59, 59));
      const at = new Date(2026, 11, 27, 10).toISOString();
      setHooks({
        musclesUk: { chest: "Груди" },
        workouts: [
          {
            ...strengthWorkout({
              id: "sunday",
              daysAgo: 0,
              exerciseId: "bench",
              primary: ["chest"],
              weightKg: 80,
              reps: 5,
            }),
            startedAt: at,
            endedAt: at,
          },
        ],
      });
      render(<Progress onNavigate={onNavigate} />);
      open(/^Тижневий обʼєм/);
      const chart = "Графік обсягу тренувань за дні поточного тижня";
      const empty = "Цього тижня підходів ще немає";
      expect(screen.getByLabelText(chart)).toBeInTheDocument();
      expect(screen.queryByText(empty)).toBeNull();
      act(() => {
        if (event === "timer") vi.advanceTimersByTime(3000);
        else {
          vi.setSystemTime(new Date(2026, 11, 28, 8));
          window.dispatchEvent(new Event("focus"));
        }
      });
      expect.soft(screen.queryByLabelText(chart)).toBeNull();
      expect.soft(screen.queryByText(empty)).toBeInTheDocument();
      expect(
        screen.getByText("Поки без обʼєму за тиждень"),
      ).toBeInTheDocument();
      expect(screen.getByRole("row", { name: "Груди 1" })).toBeInTheDocument();
    },
  );
  it("renders the weekly-volume card once any workout has ended", () => {
    setHooks({
      workouts: [
        strengthWorkout({
          id: "w1",
          daysAgo: 0,
          exerciseId: "bench",
          primary: ["chest"],
          weightKg: 80,
          reps: 5,
        }),
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    open(/^Тижневий обʼєм/);
    expect(
      screen.getByLabelText("Графік обсягу тренувань за дні поточного тижня"),
    ).toBeInTheDocument();
  });

  it("renders weight + body-fat trend charts when there are ≥2 points each", () => {
    setHooks({
      entries: [
        { id: "c", at: "2026-05-21T08:00:00Z", weightKg: 82, bodyFatPct: 18 },
        { id: "b", at: "2026-05-14T08:00:00Z", weightKg: 83, bodyFatPct: 19 },
        { id: "a", at: "2026-05-07T08:00:00Z", weightKg: 84, bodyFatPct: 20 },
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    open(/^Вага/);
    open(/^Жир/);
    const charts = screen.getAllByTestId("mini-line-chart");
    // One weight trend + one fat trend.
    expect(charts).toHaveLength(2);
  });

  it.each([7, 8])(
    "залишає графік і різницю жиру після %i замірів талії",
    (count) => {
      setHooks({
        entries: [
          ...Array.from({ length: count }, (_, i) => ({
            id: "waist-" + i,
            at: new Date(2026, 4, 25 - i, 12).toISOString(),
            waistCm: 82,
            bodyFatPct: null,
          })),
          { id: "b", at: "2026-05-14T08:00:00Z", bodyFatPct: 18 },
          { id: "a", at: "2026-05-07T08:00:00Z", bodyFatPct: 20 },
        ],
      });
      render(<Progress onNavigate={onNavigate} />);
      open(/^Жир.*18%/);
      expect(screen.getByTestId("mini-line-chart")).toBeInTheDocument();
      expect(screen.getByText(/−2,0%/)).toBeInTheDocument();
    },
  );
  it("shows a negative fat delta in the success branch", () => {
    setHooks({
      entries: [
        { id: "b", at: "2026-05-14T08:00:00Z", bodyFatPct: 18 },
        { id: "a", at: "2026-05-07T08:00:00Z", bodyFatPct: 20 },
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    // 18 − 20 = -2.0%
    expect(screen.getByText(/−2,0%/)).toBeInTheDocument();
  });

  it("renders the wellbeing chart with ≥2 entries carrying energy/mood", () => {
    setHooks({
      workouts: [
        {
          id: "w1",
          startedAt: "2026-05-14T18:00:00Z",
          endedAt: "2026-05-14T19:00:00Z",
          items: [],
          wellbeing: { energy: 4, mood: 5 },
        },
        {
          id: "w2",
          startedAt: "2026-05-13T18:00:00Z",
          endedAt: "2026-05-13T19:00:00Z",
          items: [],
          wellbeing: { energy: 3, mood: 4 },
        },
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    open(/^Самопочуття/);
    expect(screen.getByTestId("wellbeing-chart")).toBeInTheDocument();
  });
});

describe("Progress page — muscle volume & PR board", () => {
  it("renders muscle-volume bars for the latest week", () => {
    // Both items in the SAME workout (one day) → guaranteed same Kyiv week,
    // so both muscles land in `latestData`.
    const at = new Date(NOW - 1 * DAY).toISOString();
    setHooks({
      musclesUk: { chest: "Груди", back: "Спина" },
      workouts: [
        {
          id: "w1",
          startedAt: at,
          endedAt: at,
          items: [
            {
              id: "w1-a",
              exerciseId: "bench",
              type: "strength",
              musclesPrimary: ["chest"],
              musclesSecondary: [],
              sets: [{ weightKg: 100, reps: 10 }],
            },
            {
              id: "w1-b",
              exerciseId: "row",
              type: "strength",
              musclesPrimary: ["back"],
              musclesSecondary: [],
              sets: [{ weightKg: 60, reps: 8 }],
            },
          ],
        },
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    // Both muscle labels appear in the volume-bar list (no PR chips here
    // because no exercises catalogue is provided).
    expect(screen.getByText("Груди")).toBeInTheDocument();
    expect(screen.getByText("Спина")).toBeInTheDocument();
  });

  // П3 → фідбек 2026-11-19: обʼєм по мʼязах — робочі підходи за тиждень,
  // а не внутрішній бал «у. о.», який ні з чим не звірити.
  it("labels the muscle-volume numbers as weekly working sets, not «у. о.»", () => {
    // Тренування «зараз», а не «вчора»: обʼєм рахується за поточний тиждень
    // (з понеділка), тож у понеділок «вчора» — це вже минулий тиждень, і
    // тест падав рівно раз на тиждень.
    const at = new Date(NOW).toISOString();
    setHooks({
      musclesUk: { chest: "Груди" },
      workouts: [
        {
          id: "w1",
          startedAt: at,
          endedAt: at,
          items: [
            {
              id: "w1-a",
              exerciseId: "bench",
              type: "strength",
              musclesPrimary: ["chest"],
              musclesSecondary: [],
              sets: [{ weightKg: 100, reps: 10 }],
            },
          ],
        },
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    expect(screen.queryByText(/у\. о\./)).toBeNull();
    // Один підхід 100×10: це «1», а не тоннаж ÷ 1000.
    expect(screen.getByRole("row", { name: "Груди 1" })).toBeInTheDocument();
  });

  it("filters the PR board by muscle group and resets via «Всі»", () => {
    setHooks({
      exercises: [
        { id: "bench", name: { uk: "Жим" }, primaryGroup: "chest" },
        { id: "row", name: { uk: "Тяга" }, primaryGroup: "back" },
      ],
      musclesUk: { chest: "Груди", back: "Спина" },
      workouts: [
        strengthWorkout({
          id: "w1",
          daysAgo: 1,
          exerciseId: "bench",
          primary: ["chest"],
          weightKg: 120,
          reps: 3,
        }),
        strengthWorkout({
          id: "w2",
          daysAgo: 2,
          exerciseId: "row",
          primary: ["back"],
          weightKg: 90,
          reps: 5,
        }),
        ...["press", "fly"].map((exerciseId, i) =>
          strengthWorkout({
            id: `x${i}`,
            daysAgo: 3,
            exerciseId,
            primary: ["chest"],
            weightKg: 20,
            reps: 5,
          }),
        ),
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    open(/^Усі 4$/);
    // Two PRs, both visible initially.
    expect(screen.getByText("Жим")).toBeInTheDocument();
    expect(screen.getByText("Тяга")).toBeInTheDocument();

    // Filter to "Спина" (the back group chip).
    const backChip = screen.getByRole("button", { name: "Спина" });
    fireEvent.click(backChip);
    expect(backChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Жим")).not.toBeInTheDocument();
    expect(screen.getByText("Тяга")).toBeInTheDocument();

    // Reset via the "all" chip.
    fireEvent.click(screen.getByRole("button", { name: "Всі" }));
    expect(screen.getByText("Жим")).toBeInTheDocument();
    expect(screen.getByText("Тяга")).toBeInTheDocument();

    // Згортання знімає фільтр: топ-3 показує всі групи.
    fireEvent.click(screen.getByRole("button", { name: "Спина" }));
    fireEvent.click(screen.getByRole("button", { name: "Згорнути" }));
    open(/^Усі 4$/);
    expect(screen.getByRole("button", { name: "Всі" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  // Браузерне QA 2026-08-23: фільтр PR-борда показував сирий слаг `chest`
  // поруч із локалізованим «Квадрицепс», а бейдж групи на картці грудей
  // зникав — лейбл шукався в мапі МʼЯЗІВ, де груп немає.
  it("localizes every muscle group even when it is absent from musclesUk", () => {
    setHooks({
      exercises: [
        { id: "bench", name: { uk: "Жим" }, primaryGroup: "chest" },
        { id: "squat", name: { uk: "Присід" }, primaryGroup: "quadriceps" },
      ],
      musclesUk: { quadriceps: "Квадрицепс" },
      primaryGroupsUk: { chest: "Груди", quadriceps: "Квадрицепс" },
      workouts: [
        strengthWorkout({
          id: "w1",
          daysAgo: 1,
          exerciseId: "bench",
          primary: ["pectoralis_major"],
          weightKg: 120,
          reps: 3,
        }),
        strengthWorkout({
          id: "w2",
          daysAgo: 2,
          exerciseId: "squat",
          primary: ["quadriceps"],
          weightKg: 90,
          reps: 5,
        }),
        ...["press", "fly"].map((exerciseId, i) =>
          strengthWorkout({
            id: `x${i}`,
            daysAgo: 3,
            exerciseId,
            primary: ["chest"],
            weightKg: 20,
            reps: 5,
          }),
        ),
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    open(/^Усі 4$/);

    expect(screen.getByRole("button", { name: "Груди" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "chest" })).toBeNull();
  });

  it("navigates to the exercise detail when a PR card is tapped", () => {
    setHooks({
      exercises: [{ id: "bench", name: { uk: "Жим" }, primaryGroup: "chest" }],
      musclesUk: { chest: "Груди" },
      workouts: [
        strengthWorkout({
          id: "w1",
          daysAgo: 1,
          exerciseId: "bench",
          primary: ["chest"],
          weightKg: 120,
          reps: 3,
        }),
      ],
    });
    render(<Progress onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: /Жим/ }));
    expect(onNavigate).toHaveBeenCalledWith("exercise/bench");
  });
});

describe("Progress page — група «Час і дистанція»", () => {
  const plank = {
    id: "plank",
    name: { uk: "Планка" },
    primaryGroup: "core",
    measure: "time",
  };
  const plankWorkout = () => {
    const at = new Date(NOW - DAY).toISOString();
    return {
      id: "wp",
      startedAt: at,
      endedAt: at,
      items: [
        {
          id: "wp-i",
          exerciseId: "plank",
          type: "time",
          measure: "time",
          sets: [{ weightKg: 0, reps: 0, durationSec: 90 }],
        },
      ],
    };
  };

  it("показує рекорд на час і веде на сторінку вправи", () => {
    setHooks({ workouts: [plankWorkout()], exercises: [plank] });
    render(<Progress onNavigate={onNavigate} />);
    expect(
      screen.getByRole("heading", { name: "Час і дистанція" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1:30")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Планка"));
    expect(onNavigate).toHaveBeenCalledWith("exercise/plank");
  });

  it("лише рекорди часу: порожньої силової картки немає", () => {
    setHooks({ workouts: [plankWorkout()], exercises: [plank] });
    render(<Progress onNavigate={onNavigate} />);
    expect(screen.queryByText(/Поки немає силових рекордів/)).toBeNull();
    expect(screen.queryByText("Найкращі результати")).toBeNull();
  });

  it("без не-силових записів групи немає зовсім", () => {
    setHooks({
      workouts: [
        strengthWorkout({
          id: "w1",
          daysAgo: 1,
          exerciseId: "bench",
          primary: ["chest"],
          weightKg: 80,
          reps: 5,
        }),
      ],
      exercises: [{ id: "bench", name: { uk: "Жим" }, primaryGroup: "chest" }],
    });
    render(<Progress onNavigate={onNavigate} />);
    expect(screen.queryByText(/Час і дистанція/)).toBeNull();
  });
});
