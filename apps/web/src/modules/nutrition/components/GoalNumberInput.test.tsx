// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalNumberInput } from "./GoalNumberInput";

function setup(
  value: number | null = null,
  field: "kcal" | "protein_g" = "kcal",
) {
  const onCommit = vi.fn();
  const utils = render(
    <GoalNumberInput
      value={value}
      field={field}
      onCommit={onCommit}
      aria-label="Ціль"
    />,
  );
  return { onCommit, input: screen.getByLabelText("Ціль"), ...utils };
}

describe("GoalNumberInput (FULL-20261126-UX-1, п. 2)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("набір «1800» по клавішах дає одне завершене значення, а не 1, 18, 180", () => {
    const { onCommit, input } = setup();
    for (const v of ["1", "18", "180", "1800"]) {
      fireEvent.change(input, { target: { value: v } });
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(1800);
  });

  it("довга пауза посеред набору НЕ комітить проміжну ціль", () => {
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "1" } });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "1800" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(1800);
  });

  it("Enter завершує значення одразу, повторний blur нічого не шле", () => {
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "2200" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(2200);
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("округлює дробове і обрізає до стелі сервера", () => {
    const first = setup();
    fireEvent.change(first.input, { target: { value: "1800.5" } });
    fireEvent.blur(first.input);
    expect(first.onCommit).toHaveBeenCalledWith(1801);
    first.unmount();

    const second = setup();
    fireEvent.change(second.input, { target: { value: "99999999" } });
    fireEvent.blur(second.input);
    expect(second.onCommit).toHaveBeenCalledWith(20_000);
    second.unmount();

    const macro = setup(null, "protein_g");
    fireEvent.change(macro.input, { target: { value: "5000" } });
    fireEvent.blur(macro.input);
    expect(macro.onCommit).toHaveBeenCalledWith(1000);
  });

  it("порожнє поле дає null, а незмінене значення нічого не шле", () => {
    const { onCommit, input } = setup(1500);
    fireEvent.change(input, { target: { value: "1500" } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(null);
  });

  it("розмонтування посеред набору не губить значення", () => {
    const { onCommit, input, unmount } = setup();
    fireEvent.change(input, { target: { value: "90" } });
    unmount();
    expect(onCommit).toHaveBeenCalledWith(90);
  });
});
