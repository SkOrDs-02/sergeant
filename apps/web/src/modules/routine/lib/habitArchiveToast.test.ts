import { expect, it, vi } from "vitest";
import type { ToastApi } from "@shared/hooks/useToast";
import { showHabitArchiveToast } from "./habitArchiveToast";

it("нова підказка закриває попередню лише цієї звички", () => {
  let id = 0;
  const show = vi.fn(() => ++id);
  const dismiss = vi.fn();
  const toast = { show, dismiss } as unknown as ToastApi;
  const water = { id: "water", name: "Вода" };

  showHabitArchiveToast(toast, water, true, vi.fn());
  showHabitArchiveToast(toast, { id: "sleep", name: "Сон" }, true, vi.fn());
  expect(dismiss).not.toHaveBeenCalled();

  showHabitArchiveToast(toast, water, false, vi.fn());
  expect(dismiss.mock.calls).toEqual([[1]]);
  expect(show).toHaveBeenLastCalledWith(
    "«Вода» відновлено",
    "success",
    expect.anything(),
    expect.objectContaining({ kind: "undo" }),
  );
});
