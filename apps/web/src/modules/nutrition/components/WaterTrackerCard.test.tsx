// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for `WaterTrackerCard` rendering + interactions.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  markFirstPullPending,
  markFirstPullSettled,
} from "../../../core/syncEngine/initialPullState";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const add = vi.fn();
const subtract = vi.fn();
const reset = vi.fn();
const setDay = vi.fn(() => true);
let syncing = false;
let storageErr = "";
let todayMl = 0;
let log: Record<string, number> = {};
vi.mock("../hooks/useWaterTracker", () => ({
  WATER_ADD_EVENT: "nutrition:water-add",
  useWaterTracker: () => ({
    todayMl,
    log,
    add,
    subtract,
    reset,
    setDay,
    syncing,
    storageErr,
  }),
}));

import { WaterTrackerCard } from "./WaterTrackerCard";

/** Свій обʼєм - в аркуші «Вода», який відкриває кут «Додати» (v3.2, 01). */
function openWaterSheet() {
  act(() => {
    window.dispatchEvent(new Event("nutrition:water-add"));
  });
}

beforeEach(() => {
  todayMl = 0;
  log = {};
  add.mockReset().mockReturnValue(true);
  subtract.mockReset().mockReturnValue(true);
  reset.mockReset().mockReturnValue(true);
  setDay.mockClear();
  syncing = false;
  storageErr = "";
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("WaterTrackerCard", () => {
  it("renders the goal progress text", () => {
    todayMl = 500;
    render(<WaterTrackerCard goalMl={2000} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Вода" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/500 мл/)).toBeInTheDocument();
    expect(screen.getByText(/2 л/)).toBeInTheDocument();
  });

  it("keeps millilitre precision when the goal is not a round litre", () => {
    todayMl = 1250;
    render(<WaterTrackerCard goalMl={2350} />);
    expect(screen.getByText(/1,25 л із 2,35 л/)).toBeInTheDocument();
  });

  it("на картці немає поля свого обʼєму і кнопки «Додати»", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.queryByLabelText("Свій обʼєм у мл")).toBeNull();
    expect(screen.queryByRole("button", { name: "Додати" })).toBeNull();
  });

  it("adds water on a quick-add tap", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByText("+200"));
    expect(add).toHaveBeenCalledWith(200);
  });

  it("adds a custom amount and shows undo", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const input = screen.getByLabelText("Свій обʼєм у мл");
    fireEvent.change(input, { target: { value: "350" } });
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(add).toHaveBeenCalledWith(350);
    // After a custom add, the undo button surfaces with the last amount.
    expect(
      screen.getByLabelText(/Відмінити останнє додавання/),
    ).toBeInTheDocument();
  });

  it("adds a custom amount on Enter", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const input = screen.getByLabelText("Свій обʼєм у мл");
    fireEvent.change(input, { target: { value: "250" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(add).toHaveBeenCalledWith(250);
  });

  it("залишає введений обсяг у відкритому аркуші, якщо запис відхилено", () => {
    add.mockReturnValueOnce(false);
    storageErr = "Воду не збережено";
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const input = screen.getByLabelText("Свій обʼєм у мл");
    fireEvent.change(input, { target: { value: "350" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input).toHaveValue("350");
    expect(screen.getByRole("alert")).toHaveTextContent("Воду не збережено");
    expect(screen.getAllByText("Воду не збережено")).toHaveLength(1);
    expect(screen.queryByLabelText(/Відмінити останнє додавання/)).toBeNull();
  });

  it("після закриття аркуша показує помилку на картці без повторного запису", () => {
    storageErr = "Воду не збережено";
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const dialog = screen.getByRole("dialog", { name: "Вода" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Закрити" }));

    expect(screen.queryByRole("dialog", { name: "Вода" })).toBeNull();
    expect(screen.getByText("Воду не збережено")).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
  });

  it("undoes the last addition", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByText("+300"));
    fireEvent.click(screen.getByLabelText(/Відмінити останнє додавання/));
    expect(subtract).toHaveBeenCalledWith(300);
  });

  it("ignores a non-positive custom amount", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const input = screen.getByLabelText("Свій обʼєм у мл");
    fireEvent.change(input, { target: { value: "0" } });
    // Button disabled → click does nothing.
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(add).not.toHaveBeenCalled();
  });

  it("keeps only digits in the custom amount", () => {
    render(<WaterTrackerCard goalMl={2000} />);
    openWaterSheet();
    const input = screen.getByLabelText<HTMLInputElement>("Свій обʼєм у мл");
    fireEvent.change(input, { target: { value: "2,5л" } });
    expect(input.value).toBe("25");
    fireEvent.change(input, { target: { value: "абв" } });
    expect(input.value).toBe("");
    expect(screen.getByRole("button", { name: "Записати" })).toBeDisabled();
  });

  it("requires a two-tap confirm to reset", () => {
    todayMl = 800;
    render(<WaterTrackerCard goalMl={2000} />);
    const resetBtn = screen.getByLabelText("Скинути воду за сьогодні");
    fireEvent.click(resetBtn);
    // First tap arms the confirm state, does not reset yet.
    expect(reset).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByLabelText("Підтвердити скидання води за сьогодні"),
    );
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("full reset clears the previous-step undo action", () => {
    todayMl = 800;
    render(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByLabelText("Скинути воду за сьогодні"));
    fireEvent.click(
      screen.getByLabelText("Підтвердити скидання води за сьогодні"),
    );
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText(/Відмінити/)).not.toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
  });

  it("clears the pending confirm after the timeout", () => {
    todayMl = 800;
    render(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByLabelText("Скинути воду за сьогодні"));
    expect(
      screen.getByLabelText("Підтвердити скидання води за сьогодні"),
    ).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(
      screen.getByLabelText("Скинути воду за сьогодні"),
    ).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();
  });

  it("hides the reset button when no water logged", () => {
    todayMl = 0;
    render(<WaterTrackerCard goalMl={2000} />);
    expect(
      screen.queryByLabelText("Скинути воду за сьогодні"),
    ).not.toBeInTheDocument();
  });

  it("opens the history sheet from the named history button", () => {
    todayMl = 500;
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.queryByText("Історія води")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Історія води/ }));
    expect(screen.getByText("Історія води")).toBeInTheDocument();
  });

  it("«Мінус склянка» віднімає 200 мл, а коли лишилось менше - лише залишок", () => {
    todayMl = 500;
    const { rerender } = render(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByRole("button", { name: /Мінус склянка/ }));
    expect(subtract).toHaveBeenLastCalledWith(200);

    todayMl = 120;
    rerender(<WaterTrackerCard goalMl={2000} />);
    fireEvent.click(screen.getByRole("button", { name: /Мінус склянка/ }));
    expect(subtract).toHaveBeenLastCalledWith(120);
  });

  it("без води за сьогодні кнопки «мінус» немає", () => {
    todayMl = 0;
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.queryByRole("button", { name: /Мінус склянка/ })).toBeNull();
  });

  it("новий пристрій до першого pull: ввід заблоковано і сказано чому", () => {
    syncing = true;
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.getByText(/Підтягую воду з хмари/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+200" })).toBeDisabled();
  });

  it("запис, який не зберігся, не мовчить", () => {
    storageErr = "Воду не збережено";
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.getByText("Воду не збережено")).toBeInTheDocument();
  });
});

describe("WaterTrackerCard під час першого pull (prod-2026-11-30)", () => {
  afterEach(() => markFirstPullSettled());

  it("показує тире замість «0 мл», поки вода їде з хмари", () => {
    markFirstPullPending();
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.getByText(/^— із 2 л$/)).toBeInTheDocument();
    expect(screen.queryByText(/0 мл/)).toBeNull();
  });

  it("після pull нуль знову показується як факт", () => {
    markFirstPullSettled();
    render(<WaterTrackerCard goalMl={2000} />);
    expect(screen.getByText(/^0 мл із 2 л$/)).toBeInTheDocument();
  });
});
