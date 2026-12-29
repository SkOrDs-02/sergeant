// @vitest-environment jsdom
/** Status: Active */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@shared/i18n/uk";
import { FirstRecordSheet } from "./FirstRecordSheet";
import { saveFirstRecord, type FirstSavedRecord } from "./firstRecord";

vi.mock("./firstRecord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./firstRecord")>()),
  saveFirstRecord: vi.fn(),
}));

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("FirstRecordSheet", () => {
  it("під час збереження витрати повторне натискання не створює другу", async () => {
    let finish!: (record: FirstSavedRecord) => void;
    vi.mocked(saveFirstRecord).mockReturnValueOnce(
      new Promise<FirstSavedRecord>((resolve) => {
        finish = resolve;
      }),
    );
    const onSaved = vi.fn();
    render(
      <FirstRecordSheet
        moduleId="finyk"
        initialName="Кава"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(screen.getByLabelText(messages.firstAction.amount), {
      target: { value: "65" },
    });
    const submit = screen.getByRole("button", {
      name: messages.firstAction.actions.finyk.submit,
    });
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(saveFirstRecord).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();

    finish({
      kind: "expense",
      description: "Кава",
      date: "2026-12-29",
      id: "test",
      category: "other",
      amount: 65,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("після помилки лишає звичку у формі й повторює з тим самим ідентифікатором", async () => {
    const saved = {
      kind: "routine",
      description: "Читати",
      date: "2026-12-29",
      kcal: null,
    } as const;
    const save = vi
      .mocked(saveFirstRecord)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(saved);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <FirstRecordSheet
        moduleId="routine"
        initialName={saved.description}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
    const submit = screen.getByRole("button", {
      name: messages.firstAction.actions.routine.submit,
    });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      messages.onboarding.presetSaveFailed,
    );
    expect(screen.getByDisplayValue(saved.description)).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(save).toHaveBeenCalledTimes(2);
    const id = save.mock.calls[0]?.[3];
    expect(id).toBeTruthy();
    expect(save.mock.calls[1]?.[3]).toBe(id);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("страву без калорій зберігає як невідому, нуль як нуль, хибне число ні", async () => {
    vi.mocked(saveFirstRecord).mockResolvedValue(false);
    render(
      <FirstRecordSheet
        moduleId="nutrition"
        initialName="Омлет"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    const name = screen.getByLabelText(messages.firstAction.name);
    const kcal = screen.getByLabelText(messages.firstAction.calories);
    const submit = screen.getByRole("button", {
      name: messages.firstAction.actions.nutrition.submit,
    });
    const savedWith = async (value: number | null, call: number) => {
      fireEvent.click(submit);
      await waitFor(() => expect(submit).toBeEnabled());
      expect(vi.mocked(saveFirstRecord).mock.calls[call]?.[2]).toBe(value);
    };
    await savedWith(null, 0);
    fireEvent.change(kcal, { target: { value: "0" } });
    await savedWith(0, 1);
    fireEvent.change(kcal, { target: { value: "багато" } });
    expect(submit).toBeDisabled();
    expect(
      screen.getByText(messages.firstAction.caloriesError),
    ).toBeInTheDocument();
    fireEvent.change(kcal, { target: { value: "" } });
    fireEvent.change(name, { target: { value: " " } });
    expect(submit).toBeDisabled();
  });
});
