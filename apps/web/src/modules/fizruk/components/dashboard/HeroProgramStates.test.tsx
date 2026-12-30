// @vitest-environment jsdom
/** Hero про тижні програми: питання про легший тиждень і підсумок. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BUILTIN_PROGRAMS } from "@sergeant/fizruk-domain";
import type { ProgramWeekView } from "../../hooks/useTrainingProgram";
import {
  programWeekHeroState,
  programWeekHint,
} from "../../lib/programWeekText";
import {
  ActiveProgramWeekLine,
  RestartProgramButton,
} from "../programs/ActiveProgramWeek";
import { LighterWeekState, ProgramFinishedState } from "./HeroProgramStates";

const program = BUILTIN_PROGRAMS[0]!;

function week(over: Partial<ProgramWeekView> = {}): ProgramWeekView {
  return {
    done: 6,
    total: 24,
    week: 3,
    weeks: 8,
    finished: false,
    lighter: false,
    offerLighter: false,
    changes: [],
    choose: vi.fn(),
    restart: vi.fn(),
    ...over,
  };
}

describe("вибір стану hero", () => {
  it("звичайний тиждень hero не змінює, лише підказку", () => {
    expect(programWeekHeroState(program, week(), false)).toBeNull();
    expect(programWeekHint("PPL", week())).toBe("PPL · тиждень 3 з 8");
    expect(programWeekHint("PPL", week({ lighter: true }))).toBe(
      "PPL · тиждень 3 з 8 · легший тиждень",
    );
    expect(programWeekHint("PPL", null)).toBe("PPL");
  });

  it("про легший не питає в день, коли сесію вже закрито", () => {
    const offer = week({ week: 5, offerLighter: true });
    expect(programWeekHeroState(program, offer, true)).toBeNull();
    expect(programWeekHeroState(program, offer, false)?.kind).toBe(
      "lighter-week",
    );
  });
});

describe("LighterWeekState", () => {
  it("дві відповіді, одна суцільна кнопка", () => {
    const w = week({ week: 5, offerLighter: true });
    render(
      <LighterWeekState
        state={{ kind: "lighter-week", programName: "PPL", week: w }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Тиждень 5 з 8" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Легший тиждень" }));
    fireEvent.click(screen.getByRole("button", { name: "Звичайний тиждень" }));
    expect(vi.mocked(w.choose).mock.calls).toEqual([[true], [false]]);
  });
});

describe("ProgramFinishedState", () => {
  it("тижні, тренування, вага на початку й наприкінці, дві дії", () => {
    const w = week({
      done: 24,
      week: 8,
      finished: true,
      changes: [
        { exerciseId: "squat", name: "Присідання", fromKg: 60, toKg: 82.5 },
      ],
    });
    const onOpenPrograms = vi.fn();
    render(
      <ProgramFinishedState
        state={{ kind: "program-finished", programName: "PPL", week: w }}
        onOpenPrograms={onOpenPrograms}
      />,
    );
    expect(screen.getByText("8 тижнів · 24 тренування")).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      /Присідання: було 60\sкг, стало 82,5\sкг/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Пройти ще раз" }));
    expect(w.restart).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Обрати іншу" }));
    expect(onOpenPrograms).toHaveBeenCalledTimes(1);
  });
});

describe("екран «Програми»", () => {
  it("рядок тижня і «Почати спочатку» з підтвердженням", () => {
    const w = week();
    render(
      <>
        <ActiveProgramWeekLine week={w} />
        <RestartProgramButton week={w} />
      </>,
    );
    expect(screen.getByText("Тиждень 3 з 8")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Почати спочатку" }));
    expect(w.restart).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Почати спочатку" });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(w.restart).toHaveBeenCalledTimes(1);
  });

  it("до першого тренування скидати нема чого", () => {
    render(<RestartProgramButton week={week({ done: 0, week: 1 })} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
