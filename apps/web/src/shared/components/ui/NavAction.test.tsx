// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { inset } = vi.hoisted(() => ({ inset: { value: 0 } }));
vi.mock("@sergeant/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sergeant/shared")>()),
  useVisualKeyboardInset: () => inset.value,
}));

import { NavAddButton } from "./NavAction";

afterEach(cleanup);

it("під клавіатурою «+» лишається в DOM, щоб діалог повернув йому фокус", () => {
  const { rerender } = render(<NavAddButton onClick={vi.fn()} />);
  const add = screen.getByRole("button", { name: "Додати" });
  inset.value = 300;
  rerender(<NavAddButton onClick={vi.fn()} />);
  expect(add).toBeInTheDocument();
  expect(add).toHaveAttribute("tabindex", "-1");
  add.focus();
  expect(add).toHaveFocus();
});
