// @vitest-environment jsdom
/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Техніка до першого pull (data-59/60) і живі регіони блоку.
 */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { KitchenEquipmentSelect } from "./KitchenEquipmentSelect";
import { KitchenPreferredSelect } from "./KitchenPreferredSelect";

let phase: "idle" | "loading" | "failed" = "idle";
vi.mock("@shared/hooks/useFirstCloudPullPhase", () => ({
  useFirstCloudPullPhase: () => phase,
}));

function Harness({ initial }: { initial?: Partial<NutritionPrefs> }) {
  const [prefs, setPrefs] = useState<NutritionPrefs>({
    ...defaultNutritionPrefs(),
    ...initial,
  });
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setPrefs((p) => ({
            ...p,
            kitchenEquipment: (p.kitchenEquipment ?? []).filter(
              (x) => x !== "stove",
            ),
          }))
        }
      >
        sync-drop-stove
      </button>
      <KitchenEquipmentSelect prefs={prefs} setPrefs={setPrefs} />
    </>
  );
}

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Кухонна техніка/ }));

describe("техніка і перший pull", () => {
  beforeEach(() => {
    phase = "idle";
  });

  it("KitchenEquipmentSelect: чипи й поле вимкнені, поки pull loading", () => {
    phase = "loading";
    render(<Harness />);
    open();
    expect(screen.getByRole("button", { name: "Плита" })).toBeDisabled();
    expect(
      screen.getByRole("textbox", { name: "Назва свого приладу" }),
    ).toBeDisabled();
  });

  it("KitchenPreferredSelect: вимкнений, поки pull loading", () => {
    phase = "loading";
    render(
      <KitchenPreferredSelect
        prefs={{ ...defaultNutritionPrefs(), kitchenEquipment: ["oven"] }}
        value={null}
        onChange={vi.fn()}
      />,
    );
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
  });

  it("живі регіони є в DOM завжди й порожні без display:none", () => {
    render(<Harness />);
    const polite = document.querySelector('[aria-live="polite"]');
    const status = document.querySelector('[role="status"]');
    expect(polite).not.toBeNull();
    expect(status).not.toBeNull();
    expect(polite?.textContent).toBe("");
    expect(polite?.className).not.toMatch(/hidden/);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    expect(document.querySelector('[aria-live="polite"]')).toBe(polite);
    expect(polite?.textContent).toMatch(/Плиту додав теж/);
  });

  it("пояснення про плиту зникає, коли плиту зняв синк", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    expect(screen.getByText(/Плиту додав теж/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "sync-drop-stove" }));
    expect(screen.queryByText(/Плиту додав теж/)).toBeNull();
  });
});
