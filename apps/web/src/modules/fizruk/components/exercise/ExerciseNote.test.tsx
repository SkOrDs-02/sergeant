// @vitest-environment jsdom
/** Нотатка до вправи: рядок, аркуш, видалення порожнім текстом. */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/sqliteWriter/index", () => ({
  triggerFizrukDualWrite: vi.fn(),
  isFizrukDualWriteRegistered: () => true,
}));

import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../lib/sqliteReader";
import { __resetFizrukSqliteReadGateForTests } from "../../lib/sqliteReadGate";
import { ExerciseNoteBlock, ExerciseNoteSheet } from "./ExerciseNote";

beforeEach(() => {
  __resetFizrukSqliteReadGateForTests();
  __setFizrukSqliteCacheForTests({ exerciseNotes: {} });
});
afterEach(() => clearFizrukSqliteCache());

const field = () => screen.getByRole("textbox", { name: "Тяга блока" });
const mount = () =>
  render(<ExerciseNoteBlock exerciseId="row" exerciseName="Тяга блока" />);

describe("ExerciseNoteBlock", () => {
  it("додає нотатку; «Зберегти» активна лише зі змінами", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Додати нотатку" }));
    const save = screen.getByRole("button", { name: "Зберегти" });
    expect(save).toBeDisabled();
    fireEvent.change(field(), { target: { value: "Сидіння на 4" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(
      screen.getByRole("button", { name: "Змінити нотатку: Сидіння на 4" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Додати нотатку" }),
    ).not.toBeInTheDocument();
  });

  it("стертий текст прибирає нотатку, поле обмежене 200 знаками", () => {
    __setFizrukSqliteCacheForTests({ exerciseNotes: { row: "Сидіння на 4" } });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /^Змінити нотатку/ }));
    expect(field()).toHaveAttribute("maxlength", "200");
    fireEvent.change(field(), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Прибрати" }));
    expect(
      screen.getByRole("button", { name: "Додати нотатку" }),
    ).toBeInTheDocument();
  });
});

describe("ExerciseNoteSheet", () => {
  const sheet = (note: string) => (
    <ExerciseNoteSheet
      exerciseName="Тяга блока"
      note={note}
      onSave={vi.fn()}
      onClose={vi.fn()}
    />
  );
  it.each([
    ["", "Сидіння 4"],
    ["Сидіння 4", "Сидіння 7"],
    ["Сидіння 4", ""],
  ])("без локальних змін приймає оновлення «%s» → «%s»", (initial, current) => {
    const { rerender } = render(sheet(initial));
    rerender(sheet(current));
    expect(field()).toHaveValue(current);
    expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
  });

  it.each(["Сидіння 7", ""])(
    "збіг із синхронізованим текстом «%s» завершує правку",
    (draft) => {
      const { rerender } = render(sheet("Сидіння 4"));
      fireEvent.change(field(), { target: { value: draft } });
      rerender(sheet(draft));
      expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
      rerender(sheet("Сидіння 8"));
      expect(field()).toHaveValue("Сидіння 8");
      expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
    },
  );

  it.each(["Сидіння 9", ""])(
    "після синхронізації зберігає власну чернетку «%s»",
    (draft) => {
      const { rerender } = render(sheet("Сидіння 4"));
      fireEvent.change(field(), { target: { value: draft } });
      rerender(sheet("Сидіння 7"));
      expect(field()).toHaveValue(draft);
      expect(
        screen.getByRole("button", { name: draft ? "Зберегти" : "Прибрати" }),
      ).toBeEnabled();
    },
  );
});
