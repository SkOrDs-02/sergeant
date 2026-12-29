// @vitest-environment jsdom
/**
 * Last validated: 2026-08-08
 * Status: Active
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Workout } from "@sergeant/fizruk-domain/domain";
import { flatMatch } from "@shared/testing/numberText";
import { WorkoutSummaryView } from "./WorkoutSummaryView";

function makeWorkout(override: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: new Date("2025-03-10T10:00:00Z").toISOString(),
    endedAt: new Date("2025-03-10T11:00:00Z").toISOString(),
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    ...override,
  };
}

describe("WorkoutSummaryView", () => {
  it("shows the finished-workout title, duration and the three stat tiles", () => {
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("Тренування завершено")).toBeInTheDocument();
    expect(screen.queryByTestId("workout-summary-art")).toBeNull();
    expect(screen.getByText("Вправ")).toBeInTheDocument();
    expect(screen.getByText("Підходів")).toBeInTheDocument();
    expect(screen.getByText("Обʼєм")).toBeInTheDocument();
  });

  it("підзаголовок: дата й тривалість через один « · » (зйомка 2026-11-18)", () => {
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const line = screen.getByText(/1 год/).closest("div");
    expect(line?.textContent).toMatch(/\d{2}:\d{2} · 1 год$/);
  });

  // PR-Z3 (аудит 2026-09-13, хвиля 6): "Обʼєм" тут — `вага_кг × повторення`
  // (`computeWorkoutTonnageKg`), не маса. Канонічний підпис "кг×повт",
  // уніфікований з `WorkoutFinishSheets` і `RecentWorkoutsSection`.
  it("labels the volume stat 'кг×повт', not bare 'кг' — the value is weight × reps, not mass", () => {
    const workout = makeWorkout({
      items: [
        {
          id: "i1",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [{ weightKg: 100, reps: 10 }],
        },
      ],
    });
    render(
      <WorkoutSummaryView
        workout={workout}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(flatMatch("1 000 кг×повт"))).toBeInTheDocument();
  });

  it("«Вправ N з M», коли зроблено не всі; одне число, коли всі (рішення founder-а 2026-11-18)", () => {
    const ex = (id: string, reps: number) => ({
      id,
      exerciseId: id,
      nameUk: id,
      primaryGroup: "back",
      musclesPrimary: [],
      musclesSecondary: [],
      type: "strength" as const,
      sets: [{ weightKg: 0, reps }],
    });
    const { rerender } = render(
      <WorkoutSummaryView
        workout={makeWorkout({ items: [ex("a", 8), ex("b", 0), ex("c", 0)] })}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("1 з 3")).toBeInTheDocument();
    rerender(
      <WorkoutSummaryView
        workout={makeWorkout({ items: [ex("a", 8), ex("b", 5)] })}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const tile = screen.getByText("Вправ").parentElement;
    expect(tile?.textContent).toContain("2");
    expect(tile?.textContent).not.toMatch(/ з /);
  });

  it("shows a skipped exercise as «—», not the empty auto-row «0×0»", () => {
    const workout = makeWorkout({
      items: [
        {
          id: "i1",
          exerciseId: "pullup",
          nameUk: "Підтягування",
          primaryGroup: "back",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [{ weightKg: 0, reps: 0 }],
        },
        {
          id: "i2",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [
            { weightKg: 60, reps: 8 },
            { weightKg: 0, reps: 0 },
          ],
        },
      ],
    });
    render(
      <WorkoutSummaryView
        workout={workout}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/0×0/)).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("60×8")).toBeInTheDocument();
  });

  it("renders the exercise list with per-item set details", () => {
    const workout = makeWorkout({
      items: [
        {
          id: "i1",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [
            { weightKg: 40, reps: 8 },
            { weightKg: 45, reps: 6 },
          ],
        },
      ],
    });
    render(
      <WorkoutSummaryView
        workout={workout}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("Жим лежачи")).toBeInTheDocument();
    expect(screen.getByText("40×8, 45×6")).toBeInTheDocument();
  });

  it("планка з трьох утримань — «3 × 30 с», плитка «Підходів» 3 (тип виміру)", () => {
    const workout = makeWorkout({
      items: [
        {
          id: "i1",
          exerciseId: "plank",
          nameUk: "Планка",
          primaryGroup: "core",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "time",
          measure: "time",
          durationSec: 90,
          sets: [1, 2, 3].map(() => ({
            weightKg: 0,
            reps: 0,
            durationSec: 30,
          })),
        },
      ],
    });
    render(
      <WorkoutSummaryView
        workout={workout}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("3 × 30 с")).toBeInTheDocument();
    expect(screen.queryByText(/0×/)).toBeNull();
  });

  // RPE is optional end-to-end (`WorkoutSetRpeMenu`) — a set without it
  // must read as a plain "80×8", never "RPE 0" or any other synthesized
  // value (canon `fizruk.md` §3: "опц. `rpe` (Borg 1..10)").
  it("shows RPE next to a set only when it was recorded, omitting it otherwise", () => {
    const workout = makeWorkout({
      items: [
        {
          id: "i1",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "strength",
          sets: [
            { weightKg: 80, reps: 8, rpe: 7 },
            { weightKg: 80, reps: 6 },
          ],
        },
      ],
    });
    render(
      <WorkoutSummaryView
        workout={workout}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("80×8 · RPE 7, 80×6")).toBeInTheDocument();
  });

  it("shows the wellbeing row only when energy or mood was recorded", () => {
    const { rerender } = render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Самопочуття/)).not.toBeInTheDocument();

    rerender(
      <WorkoutSummaryView
        workout={makeWorkout({ wellbeing: { energy: 4, mood: 5 } })}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Самопочуття/)).toBeInTheDocument();
    expect(screen.getByText(/енергія 4\/5/)).toBeInTheDocument();
    expect(screen.getByText(/настрій 5\/5/)).toBeInTheDocument();
  });

  it("shows the note only when present", () => {
    const { rerender } = render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText("Нотатка")).not.toBeInTheDocument();

    rerender(
      <WorkoutSummaryView
        workout={makeWorkout({ note: "Важко на присіданнях" })}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("Нотатка")).toBeInTheDocument();
    expect(screen.getByText("Важко на присіданнях")).toBeInTheDocument();
  });

  it("calls onRepeat from the Повторити CTA", () => {
    const onRepeat = vi.fn();
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={onRepeat}
        onClose={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    screen.getByRole("button", { name: /повторити це тренування/i }).click();
    expect(onRepeat).toHaveBeenCalledTimes(1);
  });

  it("calls onClose from the back button — PR-Z1: the only exit that does not start a new workout", () => {
    // Session chrome (header + bottom nav) is off for the whole `workout`
    // route (`FizrukApp.sessionMode`); before this, the finished-workout
    // summary had no way out except «Повторити це тренування», which
    // starts a brand-new session instead of leaving.
    const onClose = vi.fn();
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={onClose}
        onDelete={vi.fn()}
      />,
    );
    screen.getByRole("button", { name: "Повернутись до тренувань" }).click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // ux-11 (аудит 2026-10-01): свайп в історії — touch-only; на сторінці
  // підсумку мусить бути кнопка, доступна з клавіатури (WCAG 2.1.1).
  it("has a keyboard-reachable «Видалити тренування» button that calls onDelete on Enter", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={onDelete}
      />,
    );
    const del = screen.getByRole("button", { name: "Видалити тренування" });

    // Перейти з «Повторити» до меню й відкрити його клавіатурою.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByText("Інші дії")).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.tab();
    expect(del).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("зберігає секунди короткої сесії та відкидає скасовані правки", async () => {
    const onUpdateTimes = vi.fn();
    const times = {
      startedAt: "2025-03-10T10:00:05.123Z",
      endedAt: "2025-03-10T10:00:45.456Z",
    };
    render(
      <WorkoutSummaryView
        workout={makeWorkout(times)}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onUpdateTimes={onUpdateTimes}
      />,
    );
    const artwork = screen.getByTestId("workout-summary-art");
    expect(artwork).toHaveAttribute("aria-hidden", "true");
    expect(artwork).toHaveAttribute("focusable", "false");
    await userEvent.click(screen.getByText("Змінити час"));
    expect(screen.getByRole("button", { name: "Зберегти час" })).toBeEnabled();
    const end = screen.getByLabelText<HTMLInputElement>("Завершення");
    expect(new Date(end.value).getSeconds()).toBe(45);
    fireEvent.change(end, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Зберегти час" })).toBeDisabled();
    await userEvent.click(screen.getByText("Скасувати"));
    expect(onUpdateTimes).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Змінити час"));
    await userEvent.click(screen.getByText("Зберегти час"));
    expect(onUpdateTimes).toHaveBeenCalledWith(times);
  });
  it("data-37: редактор часу зберігає виправлені початок і кінець", async () => {
    const onUpdateTimes = vi.fn();
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onUpdateTimes={onUpdateTimes}
      />,
    );
    await userEvent.click(screen.getByText("Змінити час"));
    fireEvent.change(screen.getByLabelText("Початок"), {
      target: { value: "2025-03-10T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Завершення"), {
      target: { value: "2025-03-10T10:45" },
    });
    await userEvent.click(screen.getByText("Зберегти час"));
    expect(onUpdateTimes).toHaveBeenCalledTimes(1);
    const patch = onUpdateTimes.mock.calls[0]![0];
    expect(Date.parse(patch.endedAt) - Date.parse(patch.startedAt)).toBe(
      45 * 60_000,
    );
  });

  it("data-37: кінець раніше за початок не зберігається", async () => {
    const onUpdateTimes = vi.fn();
    render(
      <WorkoutSummaryView
        workout={makeWorkout()}
        onRepeat={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onUpdateTimes={onUpdateTimes}
      />,
    );
    await userEvent.click(screen.getByText("Змінити час"));
    fireEvent.change(screen.getByLabelText("Завершення"), {
      target: { value: "2025-03-09T10:00" },
    });
    expect(screen.getByText("Зберегти час").closest("button")).toBeDisabled();
    expect(onUpdateTimes).not.toHaveBeenCalled();
  });
});
