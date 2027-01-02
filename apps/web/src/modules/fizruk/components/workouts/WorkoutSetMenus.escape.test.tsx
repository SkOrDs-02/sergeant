// @vitest-environment jsdom
// Status: Active. Escape на кнопці відкритого меню підходу.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, onTestFinished, expect, it, vi } from "vitest";
import { WorkoutSetRpeMenu } from "./WorkoutSetRpeMenu";
import { WorkoutSetTypeMenu } from "./WorkoutSetTypeMenu";

afterEach(cleanup);

it.each(["type", "RPE"])(
  "Escape closes %s from its trigger and bubbles only when closed",
  (kind) => {
    const parent = vi.fn();
    document.addEventListener("keydown", parent);
    onTestFinished(() => document.removeEventListener("keydown", parent));
    const onChange = vi.fn();
    render(
      <>
        {kind === "type" ? (
          <WorkoutSetTypeMenu
            setNumber={1}
            value="warmup"
            isCurrent
            onChange={onChange}
          />
        ) : (
          <WorkoutSetRpeMenu setNumber={1} value={7} onChange={onChange} />
        )}
      </>,
    );
    const trigger = screen.getByRole("button");
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    expect(parent).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(parent).toHaveBeenCalledTimes(1);
  },
);
