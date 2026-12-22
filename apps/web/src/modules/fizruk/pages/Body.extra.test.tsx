// @vitest-environment jsdom
/**
 * Extended Body-page tests covering branches the first wave skipped:
 *  - the stats summary (avg sleep from recentWith, latest weight from the
 *    cross-store union selector — W1-WEIGHT-SOT стадія 1);
 *  - the optional Measurements + Atlas CTAs;
 *  - the trend cards render once ≥2 data points exist (and the journal);
 *  - delete-journal-entry fires the undo toast;
 *  - keyboard roving on the energy / mood radiogroups (Arrow / Home / End).
 *
 * `useDailyLog` is mocked; the real `useApiForm` is kept. Heavy chart +
 * trend-card children are stubbed to markers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";

const addEntry = vi.fn();
const deleteEntry = vi.fn();
const restoreEntry = vi.fn();
const recentWith = vi.fn();
const showUndoToast = vi.fn();

let entries: Array<Record<string, unknown>> = [];
let measurementEntries: Array<Record<string, unknown>> = [];

vi.mock("../hooks/useDailyLog", () => ({
  useDailyLog: () => ({
    entries,
    latest: entries[0] ?? null,
    addEntry,
    deleteEntry,
    restoreEntry,
    recentWith,
  }),
}));

vi.mock("../hooks/useMeasurements", () => ({
  useMeasurements: () => ({
    entries: measurementEntries,
    addEntry: vi.fn(),
    deleteEntry: vi.fn(),
    restoreEntry: vi.fn(),
  }),
}));

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ warning: vi.fn(), success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (...args: unknown[]) => showUndoToast(...args),
}));

vi.mock("@shared/lib/storage/storage", async () => {
  const actual = await vi.importActual<
    typeof import("@shared/lib/storage/storage")
  >("@shared/lib/storage/storage");
  return { ...actual, safeRemoveLS: vi.fn() };
});

vi.mock("../components/MiniLineChart", () => ({
  MiniLineChart: () => <div data-testid="mini-line-chart" />,
}));

vi.mock("../components/InjuryManager", () => ({
  InjuryManager: () => <div data-testid="injury-manager" />,
}));

vi.mock("../components/RecoveryFocusCard", () => ({
  RecoveryFocusCard: ({ onOpenAtlas }: { onOpenAtlas: () => void }) => (
    <button type="button" onClick={onOpenAtlas}>
      recovery-focus
    </button>
  ),
}));

import { Body } from "./Body";

function twoPoints(field: string) {
  return [
    { id: "e1", at: "2026-06-22T08:00:00Z", [field]: 80 },
    { id: "e2", at: "2026-06-20T08:00:00Z", [field]: 82 },
  ];
}

beforeEach(() => {
  entries = [];
  measurementEntries = [];
  // Default: every metric has zero history.
  recentWith.mockReturnValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Body page — stats + optional CTAs", () => {
  it("підказує в полях останню вагу й сон", () => {
    entries = [{ id: "w", at: "2026-06-22T08:00:00Z", weightKg: 81.6 }];
    recentWith.mockImplementation((field: string) =>
      field === "sleepHours"
        ? [{ id: "s", at: "2026-06-22T08:00:00Z", sleepHours: 7 }]
        : [],
    );
    render(<Body />);
    expect(screen.getByLabelText("Вага (кг)")).toHaveAttribute(
      "placeholder",
      "81,6",
    );
    expect(screen.getByLabelText("Сон (год)")).toHaveAttribute(
      "placeholder",
      "7",
    );
  });

  it("бере вагу із «Замірів», коли daily_log порожній (регресія W1-WEIGHT-SOT)", () => {
    measurementEntries = [
      { id: "m1", at: "2026-06-22T08:00:00Z", weightKg: 77 },
    ];
    render(<Body />);
    expect(screen.getByLabelText("Вага (кг)")).toHaveAttribute(
      "placeholder",
      "77",
    );
  });

  it("renders the RecoveryFocusCard only when onOpenAtlas is provided", () => {
    const onOpenAtlas = vi.fn();
    render(<Body onOpenAtlas={onOpenAtlas} />);
    const btn = screen.getByRole("button", { name: "recovery-focus" });
    fireEvent.click(btn);
    expect(onOpenAtlas).toHaveBeenCalledTimes(1);
  });
});

describe("Body page — trends + journal", () => {
  it("«Динаміка» зʼявляється з двох точок і відкриває графік", () => {
    // Вага тепер union-джерело: два різні дні дають дві точки графіка.
    entries = twoPoints("weightKg");
    render(<Body />);
    expect(screen.queryByTestId("mini-line-chart")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Динаміка/ }));
    expect(screen.getByTestId("mini-line-chart")).toBeInTheDocument();
  });

  it("renders the journal section and deletes an entry via the undo toast", () => {
    entries = [
      {
        id: "j1",
        at: "2026-06-22T08:00:00Z",
        weightKg: 80,
        sleepHours: 7,
        energyLevel: 4,
        moodScore: 3,
        note: "ок",
      },
    ];
    render(<Body />);
    fireEvent.click(screen.getByRole("button", { name: /^Журнал/ }));
    fireEvent.click(screen.getByRole("button", { name: /Видалити/i }));
    expect(deleteEntry).toHaveBeenCalledWith("j1");
    expect(showUndoToast).toHaveBeenCalledTimes(1);
  });
});

describe("Body page — radiogroup keyboard roving", () => {
  // Клавіші ловить радіо-кнопка зі зупинкою Tab (`ChoiceGroup`), а не контейнер.
  const stop = (group: HTMLElement) =>
    within(group)
      .getAllByRole("radio")
      .find((r) => r.tabIndex === 0)!;

  it("ArrowRight selects the next energy value", () => {
    render(<Body />);
    const group = screen.getByRole("radiogroup", { name: "Енергія" });
    fireEvent.keyDown(stop(group), { key: "ArrowRight" });
    // First press moves from null(→0 idx) to value 1; selected radio appears.
    const radios = within(group).getAllByRole("radio");
    expect(radios.some((r) => r.getAttribute("aria-checked") === "true")).toBe(
      true,
    );
  });

  it("Home selects the first value and End selects the last on mood", () => {
    render(<Body />);
    const group = screen.getByRole("radiogroup", { name: "Настрій" });
    fireEvent.keyDown(stop(group), { key: "End" });
    let radios = within(group).getAllByRole("radio");
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(stop(group), { key: "Home" });
    radios = within(group).getAllByRole("radio");
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
  });

  it("ArrowLeft wraps from the first value to the last", () => {
    render(<Body />);
    const group = screen.getByRole("radiogroup", { name: "Енергія" });
    fireEvent.keyDown(stop(group), { key: "Home" });
    fireEvent.keyDown(stop(group), { key: "ArrowLeft" });
    const radios = within(group).getAllByRole("radio");
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
  });

  // Defect #3: from an EMPTY selection (nothing picked yet, not "wrapped
  // from 1"), the first ArrowLeft/Up press used to land on 4 — the never-
  // taken `?? 5` fallback masked a modulo bug ((−1 − 1 + 5) % 5 === 3).
  it("ArrowLeft from an empty selection lands on the last value (5), not 4", () => {
    render(<Body />);
    const group = screen.getByRole("radiogroup", { name: "Настрій" });
    fireEvent.keyDown(stop(group), { key: "ArrowLeft" });
    const radios = within(group).getAllByRole("radio");
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
    expect(radios[3]!.getAttribute("aria-checked")).toBe("false");
  });

  // Same edge case via ArrowUp (aliases ArrowLeft in this roving pattern).
  it("ArrowUp from an empty selection lands on the last value (5), not 4", () => {
    render(<Body />);
    const group = screen.getByRole("radiogroup", { name: "Енергія" });
    fireEvent.keyDown(stop(group), { key: "ArrowUp" });
    const radios = within(group).getAllByRole("radio");
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
  });
});
