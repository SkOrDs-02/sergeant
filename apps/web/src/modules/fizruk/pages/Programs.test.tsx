// @vitest-environment jsdom
/**
 * Page tests for the Programs screen (page-audit-07 F5).
 *
 * Exercises the page wiring the audit flagged as untested:
 *  - the DEVICE-local `todayDayIndex` (ADR-0078) drives "Розпочати сьогодні"
 *    vs "Сьогодні відпочинок" for the active program (F2);
 *  - the day-strip carries a screen-reader summary (F16);
 *  - starting a session resolves the schedule sessionKey safely and never
 *    crashes on a missing session (F6);
 *  - activate / deactivate CTAs fire the injected callbacks.
 *
 * `useExerciseCatalog` is mocked; `weekdayIndex` (from `@sergeant/fizruk-domain`)
 * is mocked so "today" is deterministic regardless of the host clock, except
 * in the dedicated ADR-0078 regression test below, which wires the mock
 * through to the REAL `weekdayIndex` implementation under a frozen system
 * clock — proving the page reads the device day, not Kyiv's.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";
import {
  BUILTIN_PROGRAMS,
  PROGRAM_EQUIPMENT_UK,
  PROGRAM_LEVEL_UK,
} from "@sergeant/fizruk-domain";
import type { FizrukData } from "@sergeant/fizruk-domain";

const mockWeekdayIndex = vi.fn<() => number>(() => 0);
const mockExercises = vi.fn<() => FizrukData.RawExerciseDef[]>(() => []);

vi.mock("@sergeant/fizruk-domain", async () => {
  const actual = await vi.importActual<
    typeof import("@sergeant/fizruk-domain")
  >("@sergeant/fizruk-domain");
  return { ...actual, weekdayIndex: () => mockWeekdayIndex() };
});

vi.mock("../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: () => ({ exercises: mockExercises(), musclesUk: {} }),
}));

const captureException = vi.fn();
vi.mock("../../../core/observability/sentry", () => ({
  captureException: (...args: unknown[]) => captureException(...args),
}));

import { Programs } from "./Programs";

const firstProgram = BUILTIN_PROGRAMS[0]!;
const firstTrainingDay = firstProgram.schedule[0]!.day; // 1..7

function baseProps() {
  return {
    onStartWorkout: vi.fn(),
    activeProgramId: null as string | null,
    activeProgram: null as (typeof BUILTIN_PROGRAMS)[number] | null,
    activateProgram: vi.fn(),
    deactivateProgram: vi.fn(),
  };
}

beforeEach(() => {
  mockWeekdayIndex.mockReturnValue(0);
  mockExercises.mockReturnValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Programs page", () => {
  it("при збої журналу лишає деталі без активації програми", () => {
    render(<Programs {...baseProps()} readFailed />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не вдалося відкрити журнал",
    );
    expect(screen.queryByRole("button", { name: "Активувати" })).toBeNull();
    const details = screen.getAllByRole("button", { name: "Деталі" })[0]!;
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
  });
  it("mounts without crashing", () => {
    expect(() => render(<Programs {...baseProps()} />)).not.toThrow();
  });

  it("renders every built-in program by name", () => {
    render(<Programs {...baseProps()} />);
    for (const prog of BUILTIN_PROGRAMS) {
      expect(screen.getAllByText(prog.name).length).toBeGreaterThan(0);
    }
  });

  it("показує на кожній картці мітки рівня й обладнання з контекстом для скрінрідера", () => {
    render(<Programs {...baseProps()} />);
    for (const prog of BUILTIN_PROGRAMS) {
      const card = screen
        .getByRole("heading", { name: prog.name })
        .closest(".rounded-panel") as HTMLElement;
      expect(card.textContent).toContain(
        `Рівень: ${PROGRAM_LEVEL_UK[prog.level]}`,
      );
      expect(card.textContent).toContain(
        `Обладнання: ${PROGRAM_EQUIPMENT_UK[prog.equipment]}`,
      );
    }
    const kettlebell = screen
      .getByRole("heading", { name: "Гиря: все тіло" })
      .closest(".rounded-panel") as HTMLElement;
    expect(within(kettlebell).getByText("Гиря")).toBeTruthy();
    expect(within(kettlebell).getByText("Початковий")).toBeTruthy();
    const labelsRow = within(kettlebell).getByText("Гиря").parentElement!;
    expect(labelsRow.textContent).toContain("дн/тиждень");
    expect(within(labelsRow).queryByRole("heading")).toBeNull();
  });

  it("shows an Активувати CTA for an inactive program", () => {
    render(<Programs {...baseProps()} />);
    expect(
      screen.getAllByRole("button", { name: "Активувати" }).length,
    ).toBeGreaterThan(0);
  });

  it("fires activateProgram when Активувати is clicked", () => {
    const props = baseProps();
    render(<Programs {...props} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Активувати" })[0]!);
    expect(props.activateProgram).toHaveBeenCalledWith(BUILTIN_PROGRAMS[0]!.id);
  });

  it("gives each day-strip a screen-reader schedule summary (F16)", () => {
    render(<Programs {...baseProps()} />);
    const strips = screen.getAllByRole("img", {
      name: new RegExp(`Розклад програми ${firstProgram.name}`),
    });
    expect(strips.length).toBeGreaterThan(0);
  });

  it('shows "Розпочати сьогодні" on a training day for the active program (F2)', () => {
    // Anchor "today" to the program's first scheduled training day.
    mockWeekdayIndex.mockReturnValue(firstTrainingDay - 1);
    const props = baseProps();
    props.activeProgramId = firstProgram.id;
    props.activeProgram = firstProgram;
    render(<Programs {...props} />);
    expect(
      screen.getByRole("button", { name: "Розпочати сьогодні" }),
    ).toBeInTheDocument();
  });

  it("фарбує активну програму й дні тренувань акцентом модуля, не success", () => {
    // Module-accent containment: усередині Фізрука зелений `success`
    // читається як чужий hue (критика екранів 2026-09-23). Виняток є лише
    // для рекомендованого відпочинку (рішення власника 2026-08-08), і цей
    // екран під нього не підпадає.
    mockWeekdayIndex.mockReturnValue(firstTrainingDay - 1);
    const props = baseProps();
    props.activeProgramId = firstProgram.id;
    props.activeProgram = firstProgram;
    const { container } = render(<Programs {...props} />);
    expect(container.querySelector('[class*="success"]')).toBeNull();
    expect(screen.getByText("Активна")).toBeInTheDocument();
  });

  it('shows "Сьогодні відпочинок" on a rest day for the active program', () => {
    const trainingDays = new Set(firstProgram.schedule.map((s) => s.day - 1));
    const restIndex = [0, 1, 2, 3, 4, 5, 6].find((i) => !trainingDays.has(i));
    expect(restIndex).toBeDefined();
    mockWeekdayIndex.mockReturnValue(restIndex!);
    const props = baseProps();
    props.activeProgramId = firstProgram.id;
    props.activeProgram = firstProgram;
    render(<Programs {...props} />);
    expect(screen.getByText("Сьогодні відпочинок")).toBeInTheDocument();
  });

  it("calls onStartWorkout with the resolved session (F6)", () => {
    mockWeekdayIndex.mockReturnValue(firstTrainingDay - 1);
    const props = baseProps();
    props.activeProgramId = firstProgram.id;
    props.activeProgram = firstProgram;
    render(<Programs {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Розпочати сьогодні" }));
    expect(props.onStartWorkout).toHaveBeenCalledTimes(1);
    expect(captureException).not.toHaveBeenCalled();
    const [session, prog] = props.onStartWorkout.mock.calls[0]!;
    expect(session).toBeTruthy();
    expect(prog.id).toBe(firstProgram.id);
  });

  it("fires deactivateProgram from the header Зупинити button", () => {
    const props = baseProps();
    props.activeProgramId = firstProgram.id;
    props.activeProgram = firstProgram;
    render(<Programs {...props} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Зупинити" })[0]!);
    expect(props.deactivateProgram).toHaveBeenCalled();
  });

  it("expands program details and shows the missing-exercises fallback", () => {
    render(<Programs {...baseProps()} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Деталі" })[0]!);

    expect(
      screen.getAllByRole("button", { name: "Деталі" })[0],
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Розклад та вправи")).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "Вправ програми немає в каталозі. Додай їх вручну з тими самими ID.",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("uses ти-звертання for on-page copy, not ви-form (style-guide.uk.md)", () => {
    render(<Programs {...baseProps()} />);
    // No active program → subtitle prompts in the ти-form ("Обери", not
    // "Оберіть").
    expect(screen.getByText("Обери тренувальну програму")).toBeInTheDocument();
    expect(
      screen.queryByText("Оберіть тренувальну програму"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Деталі" })[0]!);
    expect(
      screen.getAllByText(
        "Вправ програми немає в каталозі. Додай їх вручну з тими самими ID.",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("ties the Деталі toggle to its region via aria-controls/id (a11y)", () => {
    render(<Programs {...baseProps()} />);
    const toggle = screen.getAllByRole("button", { name: "Деталі" })[0]!;
    const controlsId = toggle.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();

    fireEvent.click(toggle);

    expect(document.getElementById(controlsId!)).toBeInTheDocument();
  });

  it("renders resolved exercise names inside expanded program details", () => {
    const firstSessionKey = firstProgram.schedule[0]!.sessionKey;
    const firstSession = firstProgram.sessions[firstSessionKey]!;
    const firstExerciseId = firstSession.exerciseIds[0]!;
    mockExercises.mockReturnValue([
      {
        id: firstExerciseId,
        name: { uk: "Тестова вправа", en: "Test exercise" },
        primaryGroup: "chest",
        musclesPrimary: [],
        musclesSecondary: [],
        equipment: [],
      },
    ]);

    render(<Programs {...baseProps()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Деталі" })[0]!);

    expect(screen.getAllByText("Тестова вправа").length).toBeGreaterThan(0);
  });

  it("показує план «підходи × повтори» біля вправи (П-8: 3 підходи, діапазон з каталогу; 5×5 з опису)", () => {
    mockExercises.mockReturnValue([
      {
        id: "squat_barbell",
        name: { uk: "Присідання зі штангою", en: "Squat" },
        primaryGroup: "quadriceps",
        musclesPrimary: [],
        musclesSecondary: [],
        equipment: ["barbell"],
      },
    ]);
    render(<Programs {...baseProps()} />);
    const strengthIdx = BUILTIN_PROGRAMS.findIndex(
      (p) => p.id === "strength_5x5",
    );
    const pplIdx = BUILTIN_PROGRAMS.findIndex((p) => p.id === "ppl");
    const toggles = screen.getAllByRole("button", { name: "Деталі" });
    // Розкрита одна програма за раз.
    fireEvent.click(toggles[strengthIdx]!);
    // 5×5 A, 5×5 B, 5×5 A у розкладі — присідання в кожній.
    expect(screen.getAllByText("5×5")).toHaveLength(3);
    fireEvent.click(toggles[pplIdx]!);
    // PPL Legs двічі на тиждень: штанга → 3×5–8.
    expect(screen.getAllByText("3×5–8")).toHaveLength(2);
    expect(screen.queryByText("5×5")).toBeNull();
  });

  it("uses the DEVICE day, not Kyiv, near midnight (ADR-0078 regression)", () => {
    // 2026-04-19T22:00:00Z is Sunday on the device clock (UTC in this test
    // env), but Kyiv is already UTC+3 (EEST/DST) at that instant, so a
    // Kyiv-anchored "today" would read Monday 2026-04-20 01:00 instead.
    // The first built-in program (PPL) trains Mon–Sat and rests Sunday —
    // a stale Kyiv-based implementation would wrongly show "Розпочати
    // сьогодні" for Monday's Push day; the device-local fix must show rest.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-19T22:00:00Z"));
    // Wire the mock through to the REAL weekdayIndex implementation so this
    // test exercises actual device-clock derivation, not a hand-picked stub.
    return vi
      .importActual<typeof import("@sergeant/fizruk-domain")>(
        "@sergeant/fizruk-domain",
      )
      .then(({ weekdayIndex: actualWeekdayIndex }) => {
        mockWeekdayIndex.mockImplementation(actualWeekdayIndex);

        const props = baseProps();
        props.activeProgramId = firstProgram.id;
        props.activeProgram = firstProgram;
        render(<Programs {...props} />);

        expect(screen.getByText("Сьогодні відпочинок")).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "Розпочати сьогодні" }),
        ).not.toBeInTheDocument();

        vi.useRealTimers();
      });
  });
});
