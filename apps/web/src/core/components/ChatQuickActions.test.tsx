/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { active } = vi.hoisted(() => ({ active: { value: [] as string[] } }));
vi.mock("@shared/lib/modules/moduleFacts", () => ({
  readActiveModules: () => active.value,
}));

import { ChatQuickActions } from "./ChatQuickActions";

function setup(
  overrides: Partial<React.ComponentProps<typeof ChatQuickActions>> = {},
) {
  const onPrefill = vi.fn();
  render(
    <ChatQuickActions
      loading={false}
      online
      onPrefill={onPrefill}
      {...overrides}
    />,
  );
  return onPrefill;
}

beforeEach(() => {
  active.value = ["finyk", "nutrition", "routine", "fizruk"];
});
afterEach(cleanup);

describe("ChatQuickActions («Записати»)", () => {
  it("лише три дії запису під підписом «Записати»", () => {
    setup();
    expect(screen.getByRole("group", { name: "Записати" })).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Витрату",
      "Їжу",
      "Звичку",
    ]);
  });

  it("тап вставляє початок фрази в поле", () => {
    const onPrefill = setup();
    fireEvent.click(screen.getByText("Витрату"));
    expect(onPrefill).toHaveBeenCalledWith("Додай витрату: ");
  });

  it("вимкнений модуль не пропонує запис", () => {
    active.value = ["finyk"];
    setup();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("без дій запису немає й підпису", () => {
    active.value = ["fizruk"];
    setup();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it.each([{ loading: true }, { online: false }])(
    "%o вимикає кнопки",
    (props) => {
      setup(props);
      for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
    },
  );
});
