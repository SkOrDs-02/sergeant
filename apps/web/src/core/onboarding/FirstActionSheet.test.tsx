// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FirstActionHeroCard } from "./FirstActionSheet";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";
import { isFirstActionPending, markFirstActionPending } from "./vibePicks";

vi.mock("./FirstRecordSheet", () => ({
  FirstRecordSheet: ({
    initialName,
    onSaved,
    onClose,
  }: {
    initialName: string;
    onSaved: () => void;
    onClose: () => void;
  }) => (
    <div role="dialog">
      <span>{initialName || "Чисте поле"}</span>
      <button onClick={() => onSaved()}>Записати</button>
      <button onClick={onClose}>Закрити</button>
    </div>
  ),
}));

vi.mock("../observability/analytics", async () => {
  const actual = await vi.importActual<
    typeof import("../observability/analytics")
  >("../observability/analytics");
  return {
    ...actual,
    trackEvent: vi.fn(),
  };
});

const VIBE_PICKS_KEY = "hub_onboarding_vibes_v1";

describe("FirstActionHeroCard", () => {
  afterEach(cleanup);

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(trackEvent).mockClear();
  });

  it("asks the user to choose when no modules were picked", () => {
    render(<FirstActionHeroCard />);

    expect(screen.getByText("Почни з одного запису")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Звичка/ })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Витрата/ }),
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(trackEvent)
        .mock.calls.some(
          ([event]) => event === ANALYTICS_EVENTS.ONBOARDING_FIRST_ACTION_SHOWN,
        ),
    ).toBe(false);
  });

  it("keeps picked modules equal when several modules were picked", () => {
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["routine", "finyk"]));

    render(<FirstActionHeroCard />);

    expect(screen.getByText("Почни з одного запису")).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Витрата",
      "+ Кава",
      "Звичка",
      "+ Читати",
    ]);
  });

  it.each([
    ["Витрата", "Чисте поле"],
    ["Приклад «Кава»", "Кава"],
    ["Приклад «Читати»", "Читати"],
    ["Приклад «Омлет»", "Омлет"],
  ])("не зберігає до підтвердження %s", async (label, name) => {
    const onDismiss = vi.fn();
    markFirstActionPending();
    render(<FirstActionHeroCard onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(name);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(isFirstActionPending()).toBe(true);
    fireEvent.click(screen.getByText("Записати"));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(isFirstActionPending()).toBe(false);
  });
  it("вибір тренування не є збереженням", () => {
    const onDismiss = vi.fn();
    markFirstActionPending();
    render(<FirstActionHeroCard onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Почати тренування" }));
    expect(onDismiss).not.toHaveBeenCalled();
    expect(isFirstActionPending()).toBe(true);
  });
  it("shows only the single picked module and tracks it as primary", () => {
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["finyk"]));
    render(<FirstActionHeroCard />);
    fireEvent.click(screen.getByRole("button", { name: /^Витрата/ }));
    expect(screen.queryByText("Звичка")).toBeNull();
    expect(
      vi
        .mocked(trackEvent)
        .mock.calls.some(
          ([event, properties]) =>
            event === ANALYTICS_EVENTS.ONBOARDING_FIRST_ACTION_PICKED &&
            (properties as { via?: string }).via === "primary",
        ),
    ).toBe(true);
  });
});
