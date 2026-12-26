// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import { ToastProvider } from "@shared/hooks/useToast";
import { ToastContainer } from "@shared/components/ui/Toast";
import { RoutineActions } from "./RoutineActions";

vi.mock("@shared/lib/storage/storage", async () => {
  const actual = await vi.importActual<
    typeof import("@shared/lib/storage/storage")
  >("@shared/lib/storage/storage");
  return {
    ...actual,
    safeWriteLS: () => true,
    safeReadLS: () => null,
    safeReadStringLS: () => null,
  };
});

vi.mock("@shared/lib/adapters/haptic", () => ({
  hapticSuccess: vi.fn(),
  hapticTap: vi.fn(),
}));

function renderActions(
  props: Partial<ComponentProps<typeof RoutineActions>> = {},
) {
  return render(
    <ToastProvider>
      <RoutineActions
        mainTab="calendar"
        setMainTab={vi.fn()}
        routine={defaultRoutineState()}
        setRoutine={vi.fn()}
        quickAddHabitOpen={false}
        quickAddFocusTick={0}
        onOpenQuickAddHabit={vi.fn()}
        onCloseQuickAddHabit={vi.fn()}
        {...props}
      />
      <ToastContainer />
    </ToastProvider>,
  );
}

describe("RoutineActions", () => {
  afterEach(cleanup);

  it("«+» стоїть у нижньому меню поза списком вкладок і відкриває діалог", () => {
    const onOpenQuickAddHabit = vi.fn();
    renderActions({ onOpenQuickAddHabit });

    const add = screen.getByRole("button", { name: "Додати" });
    expect(screen.getByRole("navigation")).toContainElement(add);
    expect(screen.getByRole("tablist")).not.toContainElement(add);
    fireEvent.click(add);
    expect(onOpenQuickAddHabit).toHaveBeenCalledTimes(1);
  });

  it("shows quick-add dialog when open", () => {
    renderActions({
      quickAddHabitOpen: true,
      quickAddFocusTick: 1,
    });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
