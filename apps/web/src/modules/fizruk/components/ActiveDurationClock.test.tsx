// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ActiveDurationClock } from "./ActiveDurationClock";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ActiveDurationClock", () => {
  it("тікає раз на секунду для живої сесії", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T10:00:30Z"));
    render(
      <p data-testid="t">
        <ActiveDurationClock startedAt="2026-11-29T10:00:00Z" endedAt={null} />
      </p>,
    );
    expect(screen.getByTestId("t")).toHaveTextContent("00:30");
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId("t")).toHaveTextContent("00:35");
  });

  it("з відомим кінцем (ретро) тривалість стала й інтервалу немає", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "setInterval");
    render(
      <p data-testid="t">
        <ActiveDurationClock
          startedAt="2026-11-29T10:00:00Z"
          endedAt="2026-11-29T10:50:00Z"
        />
      </p>,
    );
    expect(screen.getByTestId("t")).toHaveTextContent("50:00");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
