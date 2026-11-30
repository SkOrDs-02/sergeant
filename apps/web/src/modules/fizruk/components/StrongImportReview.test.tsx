// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@shared/hooks/useToast";
import { FizrukData } from "@sergeant/fizruk-domain";

vi.mock("../../../core/auth/useLocalUserId", () => ({
  useLocalUserId: () => "test-user",
}));

import { StrongImportReview } from "./StrongImportReview";

const fixture = readFileSync(
  "src/modules/fizruk/lib/__fixtures__/strong-export.csv",
  "utf8",
);

function makeExercise(id: string, englishName: string) {
  return {
    id,
    name: { uk: englishName, en: englishName },
    muscles: { primary: [], secondary: [] },
    equipment: [],
  } as unknown as FizrukData.RawExerciseDef;
}

function renderReview(open = true) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <StrongImportReview
        open={open}
        onClose={onClose}
        exercises={[makeExercise("walking", "Walking")]}
      />
    </ToastProvider>,
  );
  return onClose;
}

describe("StrongImportReview", () => {
  it("hides the dialog when closed", () => {
    renderReview(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows parser errors and prevents an invalid import", async () => {
    renderReview();
    const csv = fixture.replace("Workout Name", "Title");
    const file = new File([csv], "workouts.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    await userEvent.upload(screen.getByLabelText("Файл тренувань"), file);
    expect(
      await screen.findByText(/Strong workout CSV header is unknown/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Записати імпорт" }),
    ).toBeDisabled();
  });

  it("lets the user select a match and commits only retained items", async () => {
    const onClose = renderReview();
    const file = new File([fixture], "strong-export.csv", {
      type: "text/csv",
    });
    Object.defineProperty(file, "text", { value: async () => fixture });
    await userEvent.upload(screen.getByLabelText("Файл тренувань"), file);
    await screen.findByText("Потребують звіряння");
    fireEvent.click(screen.getByRole("button", { name: "lb" }));
    expect(screen.getByRole("button", { name: "lb" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.change(screen.getAllByRole("combobox")[0]!, {
      target: { value: "walking" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Записати імпорт" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Записати імпорт" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("asks the distance unit only when the file has distances and previews it", async () => {
    renderReview();
    const csv = [
      "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE",
      "2024-03-04 07:15:00,Run,30m,Walking,1,0,0,5.2,1500,",
    ].join("\n");
    const file = new File([csv], "run.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    await userEvent.upload(screen.getByLabelText("Файл тренувань"), file);
    const group = await screen.findByRole("radiogroup", {
      name: "Одиниця дистанції у файлі тренувань",
    });
    // Дріб і медіана < 100 → дефолт «км».
    expect(screen.getByRole("radio", { name: "км" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(group.parentElement).toHaveTextContent("5,2 → 5,2 км");
    fireEvent.click(screen.getByRole("radio", { name: "метри" }));
    expect(group.parentElement).toHaveTextContent("5,2 → 5 м");
    fireEvent.click(screen.getByRole("radio", { name: "милі" }));
    expect(group.parentElement).toHaveTextContent("5,2 → 8,37 км");
  });

  it("does not ask the distance unit for a file without distances", async () => {
    renderReview();
    const csv = [
      "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE",
      "2024-03-05 19:02:11,Push,1h,Bench Press (Barbell),1,62.5,10.0,0,0.0,",
    ].join("\n");
    const file = new File([csv], "push.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    await userEvent.upload(screen.getByLabelText("Файл тренувань"), file);
    await screen.findByText("Потребують звіряння");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });
});
