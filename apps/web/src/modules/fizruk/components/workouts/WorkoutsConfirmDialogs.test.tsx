// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { beginInjuryPull } from "../../../../core/syncEngine/injuryPullState";
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { WorkoutsConfirmDialogs } from "./WorkoutsConfirmDialogs";

function baseProps(
  overrides: Partial<Parameters<typeof WorkoutsConfirmDialogs>[0]> = {},
) {
  return {
    deleteExerciseConfirm: false,
    onDeleteExerciseConfirm: vi.fn(),
    onDeleteExerciseCancel: vi.fn(),
    riskyStartOpen: false,
    onRiskyStartConfirm: vi.fn(),
    onRiskyStartCancel: vi.fn(),
    activeWorkoutConflictOpen: false,
    onFinishActiveAndContinue: vi.fn(),
    onDiscardActiveAndContinue: vi.fn(),
    onCancelActiveConflict: vi.fn(),
    ...overrides,
  };
}

describe("WorkoutsConfirmDialogs", () => {
  beforeEach(cleanup);

  it("renders neither dialog when both are closed", () => {
    render(<WorkoutsConfirmDialogs {...baseProps()} />);
    expect(screen.queryByText("Видалити вправу?")).not.toBeInTheDocument();
    expect(screen.queryByText("Є позначка болю")).not.toBeInTheDocument();
  });

  it("opens the delete-exercise confirm and wires confirm/cancel", () => {
    const onDeleteExerciseConfirm = vi.fn();
    const onDeleteExerciseCancel = vi.fn();
    render(
      <WorkoutsConfirmDialogs
        {...baseProps({
          deleteExerciseConfirm: true,
          onDeleteExerciseConfirm,
          onDeleteExerciseCancel,
        })}
      />,
    );
    expect(screen.getByText("Видалити вправу?")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Видалити"));
    expect(onDeleteExerciseConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Скасувати"));
    expect(onDeleteExerciseCancel).toHaveBeenCalledTimes(1);
  });

  it("opens the pain warning when riskyStartOpen is set and wires confirm/cancel", () => {
    const onRiskyStartConfirm = vi.fn();
    const onRiskyStartCancel = vi.fn();

    render(
      <WorkoutsConfirmDialogs
        {...baseProps({
          riskyStartOpen: true,
          onRiskyStartConfirm,
          onRiskyStartCancel,
        })}
      />,
    );
    expect(screen.getByText("Є позначка болю")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Почати все одно"));
    expect(onRiskyStartConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Скасувати"));
    expect(onRiskyStartCancel).toHaveBeenCalledTimes(1);
  });

  it("під час синхронізації позначок можна скасувати конфлікт", () => {
    const props = baseProps({ activeWorkoutConflictOpen: true });
    const finish = beginInjuryPull();
    try {
      render(<WorkoutsConfirmDialogs {...props} />);
      fireEvent.click(screen.getByText("Завершити старе й почати нове"));
      fireEvent.click(screen.getByText("Викинути старе й почати нове"));
      fireEvent.click(screen.getByText("Скасувати"));
      expect(props.onFinishActiveAndContinue).not.toHaveBeenCalled();
      expect(props.onDiscardActiveAndContinue).not.toHaveBeenCalled();
      expect(props.onCancelActiveConflict).toHaveBeenCalledTimes(1);
    } finally {
      act(() => finish());
    }
    fireEvent.click(screen.getByText("Завершити старе й почати нове"));
    expect(props.onFinishActiveAndContinue).toHaveBeenCalledTimes(1);
  });
  it("offers all three resolutions when another workout is active", () => {
    const onFinishActiveAndContinue = vi.fn();
    const onDiscardActiveAndContinue = vi.fn();
    const onCancelActiveConflict = vi.fn();
    render(
      <WorkoutsConfirmDialogs
        {...baseProps({
          activeWorkoutConflictOpen: true,
          onFinishActiveAndContinue,
          onDiscardActiveAndContinue,
          onCancelActiveConflict,
        })}
      />,
    );

    fireEvent.click(screen.getByText("Завершити старе й почати нове"));
    fireEvent.click(screen.getByText("Викинути старе й почати нове"));
    fireEvent.click(screen.getByText("Скасувати"));

    expect(onFinishActiveAndContinue).toHaveBeenCalledTimes(1);
    expect(onDiscardActiveAndContinue).toHaveBeenCalledTimes(1);
    expect(onCancelActiveConflict).toHaveBeenCalledTimes(1);
  });
});
