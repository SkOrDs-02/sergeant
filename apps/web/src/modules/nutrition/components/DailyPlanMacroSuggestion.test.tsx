// @vitest-environment jsdom
//
// Пропозиція решти макро (рішення власника 2026-11-29): нічого не пишеться,
// доки людина не натисне «Підставити»; заповнюються лише порожні поля.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { STORAGE_KEYS } from "@sergeant/shared";
import {
  defaultNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

import type { Biometrics } from "../../../core/profile/biometrics";
import { ToastProvider } from "@shared/hooks/useToast";
import { computeNutritionTargetsFromBiometrics } from "../lib/tdee";
import { DailyPlanMacroSuggestion } from "./DailyPlanMacroSuggestion";

const biometrics: Biometrics = {
  heightCm: 180,
  birthDate: "1995-01-15",
  sex: "male",
  activityLevel: "moderate",
  weightKg: 80,
  weightUpdatedAt: "2026-01-01T00:00:00.000Z",
  countWorkoutsInGoal: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function norm(text: string | null): string {
  return (text ?? "").replace(/\s/g, " ");
}

function renderSuggestion(
  patch: Partial<NutritionPrefs>,
  opts: { withBiometrics?: boolean } = {},
) {
  if (opts.withBiometrics) {
    localStorage.setItem(
      STORAGE_KEYS.HUB_BIOMETRICS,
      JSON.stringify(biometrics),
    );
  }
  const setPrefs = vi.fn();
  const prefs = { ...defaultNutritionPrefs(), ...patch };
  render(
    <MemoryRouter>
      <ToastProvider>
        <DailyPlanMacroSuggestion prefs={prefs} setPrefs={setPrefs} />
      </ToastProvider>
    </MemoryRouter>,
  );
  return { setPrefs, prefs };
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("DailyPlanMacroSuggestion", () => {
  it("пропонує решту від ккал, які вписала людина, і нічого не пише сам", () => {
    const { setPrefs } = renderSuggestion(
      { dailyTargetKcal: 2300, dailyTargetProtein_g: 150 },
      { withBiometrics: true },
    );
    expect(norm(screen.getByTestId("macro-suggestion").textContent)).toContain(
      "Пропоную решту: 2 300 ккал, жири 75 г, вуглеводи 255 г",
    );
    expect(setPrefs).not.toHaveBeenCalled();
  });

  it("«Підставити» заповнює лише порожні поля й не чіпає введене", () => {
    const { setPrefs } = renderSuggestion(
      { dailyTargetKcal: 2300, dailyTargetProtein_g: 150 },
      { withBiometrics: true },
    );
    fireEvent.click(screen.getByRole("button", { name: "Підставити" }));
    expect(setPrefs).toHaveBeenCalledTimes(1);
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;

    const fresh = updater({
      ...defaultNutritionPrefs(),
      dailyTargetKcal: 2300,
      dailyTargetProtein_g: 150,
    });
    expect(fresh).toMatchObject({
      dailyTargetKcal: 2300,
      dailyTargetProtein_g: 150,
      dailyTargetFat_g: 75,
      dailyTargetCarbs_g: 255,
    });

    // Людина встигла вписати жири до натискання: її число лишається.
    const raced = updater({
      ...defaultNutritionPrefs(),
      dailyTargetKcal: 2300,
      dailyTargetProtein_g: 150,
      dailyTargetFat_g: 99,
    });
    expect(raced.dailyTargetFat_g).toBe(99);
    expect(raced.dailyTargetProtein_g).toBe(150);
  });

  it("без вписаних ккал бере норму за біометрією й записує й ккал", () => {
    const { setPrefs } = renderSuggestion(
      { dailyTargetProtein_g: 150 },
      { withBiometrics: true },
    );
    const bioKcal = computeNutritionTargetsFromBiometrics(
      biometrics,
      "maintenance",
    )!.kcal;
    const text = norm(screen.getByTestId("macro-suggestion").textContent);
    expect(text).toContain("Пропоную решту");
    expect(text).toContain(
      `${String(bioKcal).replace(/(\d)(\d{3})$/, "$1 $2")} ккал`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Підставити" }));
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    const next = updater({
      ...defaultNutritionPrefs(),
      dailyTargetProtein_g: 150,
    });
    expect(next.dailyTargetKcal).toBe(bioKcal);
  });

  it("без біометрії й ккал показує підказку, що веде в «Мою норму»", () => {
    renderSuggestion({ dailyTargetProtein_g: 100 });
    expect(
      screen.getByTestId("macro-suggestion-needs-norm"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("macro-suggestion")).not.toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Моя норма" }));
    });
    expect(screen.getAllByText("Моя норма").length).toBeGreaterThan(1);
  });

  it("коли введені макро більші за ціль, показує нейтральний рядок без кнопки", () => {
    renderSuggestion({ dailyTargetKcal: 1000, dailyTargetProtein_g: 300 });
    const el = screen.getByTestId("macro-suggestion-exceeds");
    expect(norm(el.textContent)).toBe(
      "Введені макро дають 1 200 ккал, а це більше за ціль 1 000 ккал.",
    );
    expect(screen.queryByRole("button", { name: "Підставити" })).toBeNull();
  });

  it("мовчить, коли макро немає зовсім або задано всі три", () => {
    const { unmount } = render(
      <MemoryRouter>
        <ToastProvider>
          <DailyPlanMacroSuggestion
            prefs={{ ...defaultNutritionPrefs(), dailyTargetKcal: 2000 }}
            setPrefs={vi.fn()}
          />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(document.body.textContent).not.toContain("Пропоную");
    unmount();
    renderSuggestion({
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 100,
      dailyTargetFat_g: 60,
      dailyTargetCarbs_g: 200,
    });
    expect(document.body.textContent).not.toContain("Пропоную");
  });
});
