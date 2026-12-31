// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const markMany = vi.fn();
const clear = vi.fn();
const initialMark = {
  id: "inj-1",
  site: "chest",
  startedAt: "2026-08-01T10:00:00.000Z",
  clearedAt: null,
  note: "",
};
let active = [initialMark];
vi.mock("../hooks/useInjuries", () => ({
  useInjuries: () => ({
    all: active,
    active,
    activeSites: new Set(active.map((mark) => mark.site)),
    mark: vi.fn(),
    markMany,
    clear,
    remove: vi.fn(),
  }),
}));
const error = vi.fn<
  (...args: [unknown, unknown, { onClick: () => void }]) => number
>(() => 17);
const dismiss = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error, dismiss }),
}));

import { InjuryManager } from "./InjuryManager";

afterEach(() => {
  active = [initialMark];
  cleanup();
  vi.clearAllMocks();
});

/** Зони сховані в рядку «Щось болить?»: відкриваємо його. */
function renderOpen() {
  const view = render(<InjuryManager />);
  fireEvent.click(screen.getByRole("button", { name: /Щось болить/ }));
  return view;
}

describe("InjuryManager", () => {
  it("shows open marks and clears them explicitly", async () => {
    renderOpen();
    expect(screen.getAllByText("Груди").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Зняти" }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith("inj-1"));
  });

  it("allows selecting several muscle groups", async () => {
    renderOpen();
    // Мʼязи згорнуті за замовчуванням (патерн фініш-фло, 2026-08-08) —
    // спершу розгорнути групу.
    fireEvent.click(screen.getByRole("button", { name: /Мʼязи/ }));
    fireEvent.click(screen.getByRole("button", { name: "Трицепс" }));
    fireEvent.click(screen.getByRole("button", { name: "Литки" }));
    fireEvent.click(screen.getByRole("button", { name: "Позначити біль" }));
    // Усі обрані зони — одним викликом (data-36: цикл `mark` лишав одну).
    await waitFor(() => expect(markMany).toHaveBeenCalledTimes(1));
    expect(markMany).toHaveBeenCalledWith(["triceps", "calves"]);
  });

  it("offers joints and spinal segments, not only atlas muscles", async () => {
    // The whole point of ADR-0083: a muscle-only keyspace cannot name knee or
    // shoulder pain. If these disappear, the model silently reverts to the
    // broken pre-0083 behaviour with no test failure elsewhere.
    renderOpen();
    fireEvent.click(screen.getByRole("button", { name: "Коліно" }));
    fireEvent.click(screen.getByRole("button", { name: "Поперек" }));
    fireEvent.click(screen.getByRole("button", { name: "Позначити біль" }));
    await waitFor(() => expect(markMany).toHaveBeenCalledTimes(1));
    expect(markMany).toHaveBeenCalledWith(["knee", "spine-lumbar"]);
  });

  it("renders joints expanded but muscles collapsed by default", () => {
    renderOpen();
    // Суглоби видно одразу…
    expect(screen.getByRole("button", { name: "Коліно" })).toBeInTheDocument();
    // …а мʼязові чипи — ні, лише тогл групи.
    expect(
      screen.queryByRole("button", { name: "Трицепс" }),
    ).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /Мʼязи/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Трицепс" })).toBeInTheDocument();
  });

  it("does not offer a site that already carries an open mark", () => {
    renderOpen();
    fireEvent.click(screen.getByRole("button", { name: /Мʼязи/ }));
    const chestChip = screen
      .getAllByRole("button", { name: "Груди" })
      .find((el) => el.hasAttribute("disabled"));
    expect(chestChip).toBeDefined();
  });

  // Founder audit round2 2026-09-11 (D2): the Atlas picker had diverged into
  // `rounded-full` pills in a `flex-wrap` list, while the workout finish
  // flow (`WorkoutFinishSheets`) and this component's own doc comment both
  // claim a shared rectangular-grid layout. Pin the shape so it can't drift
  // back silently — mutated to `rounded-full`/`flex flex-wrap` locally to
  // confirm this fails on the old shape (see PR report).
  it("renders sites as rectangular grid chips, not rounded-full pills in flex-wrap (D2 audit)", () => {
    renderOpen();
    const chip = screen.getByRole("button", { name: "Коліно" });
    expect(chip.className).toContain("rounded-lg");
    expect(chip.className).not.toContain("rounded-full");
    expect(chip.className).toContain("w-full");
    const grid = chip.parentElement;
    expect(grid?.className).toContain("grid");
    expect(grid?.className).not.toContain("flex-wrap");
  });

  it("shows a visible check glyph on an already-marked site, not just a border tint", () => {
    renderOpen();
    fireEvent.click(screen.getByRole("button", { name: /Мʼязи/ }));
    const chestChip = screen
      .getAllByRole("button", { name: "Груди" })
      .find((el) => el.hasAttribute("disabled"));
    expect(chestChip).toHaveTextContent("✓");
  });
});

it("не повертає зняту синхронізовану позначку з чернетки іншої зони", () => {
  active = [];
  const { rerender } = renderOpen();
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Коліно"));
  fireEvent.click(button("Лікоть"));
  active = [{ ...initialMark, site: "knee" }];
  rerender(<InjuryManager />);
  expect(button("Коліно")).toBeDisabled();
  fireEvent.click(button("Зняти"));
  expect(clear).toHaveBeenCalledWith("inj-1");
  active = [];
  rerender(<InjuryManager />);
  fireEvent.click(button("Позначити біль"));
  expect(markMany).toHaveBeenCalledWith(["elbow"]);
});

it("повтор зберігає незмінений вибір після збою", () => {
  renderOpen();
  markMany.mockImplementationOnce(() => {
    throw new Error("quota");
  });
  fireEvent.click(screen.getByRole("button", { name: "Коліно" }));
  fireEvent.click(screen.getByRole("button", { name: "Позначити біль" }));
  act(() => error.mock.calls[0]![2].onClick());
  expect(markMany).toHaveBeenCalledTimes(2);
  expect(markMany).toHaveBeenLastCalledWith(["knee"]);
});

it("старий повтор не записує скасований вибір і не стирає новий", () => {
  renderOpen();
  markMany.mockImplementationOnce(() => {
    throw new Error("quota");
  });
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Коліно"));
  fireEvent.click(button("Позначити біль"));
  const retry = error.mock.calls[0]![2].onClick;
  fireEvent.click(button("Коліно"));
  fireEvent.click(button("Лікоть"));
  act(() => retry());
  expect(markMany).toHaveBeenCalledTimes(1);
  expect(button("Лікоть")).toHaveAttribute("aria-pressed", "true");
  expect(dismiss).toHaveBeenCalledWith(17);
});

it("повтор зняття не перезаписує нові позначки з іншого сеансу", () => {
  const { rerender } = renderOpen();
  clear.mockImplementationOnce(() => {
    throw new Error("write");
  });
  fireEvent.click(screen.getByRole("button", { name: "Зняти" }));
  const retry = error.mock.calls[0]![2].onClick;
  active = [initialMark, { ...initialMark, id: "inj-2", site: "elbow" }];
  rerender(<InjuryManager />);
  act(() => retry());
  expect(clear).toHaveBeenCalledTimes(1);
  expect(dismiss).toHaveBeenCalledWith(17);
});

it("повтор не діє після закриття сторінки", () => {
  const { unmount } = renderOpen();
  clear.mockImplementationOnce(() => {
    throw new Error("write");
  });
  fireEvent.click(screen.getByRole("button", { name: "Зняти" }));
  const retry = error.mock.calls[0]![2].onClick;
  unmount();
  act(() => retry());
  expect(clear).toHaveBeenCalledTimes(1);
  expect(dismiss).toHaveBeenCalledWith(17);
});
