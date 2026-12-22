// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const hero = vi.hoisted(() => ({
  value: {
    rec: { wellbeingMult: 1, wellbeingSignal: { stale: false } },
    rows: [] as unknown[],
    recoverByDate: {},
  },
}));
vi.mock("../hooks/useHeroRecovery", () => ({
  useHeroRecovery: () => hero.value,
}));

vi.mock("../hooks/useRecovery", () => ({
  useRecovery: () => hero.value.rec,
}));

import { RecoveryFocusCard } from "./RecoveryFocusCard";

const row = (label: string, atlasId: string) => ({
  kind: "muscle",
  label,
  atlasId,
  domainMuscleId: atlasId,
  status: "yellow",
  fatigue: 0.4,
});

afterEach(cleanup);
beforeEach(() => {
  hero.value = {
    rec: { wellbeingMult: 1, wellbeingSignal: { stale: false } },
    rows: [row("Сідниці", "gluteal"), row("Квадрицепс", "quadriceps")],
    recoverByDate: {},
  };
});

describe("RecoveryFocusCard", () => {
  it("каже спільний стан реченням і веде на карту мʼязів", () => {
    const onOpenAtlas = vi.fn();
    render(<RecoveryFocusCard onOpenAtlas={onOpenAtlas} />);
    expect(screen.getByText("Майже відновились")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Сідниці:/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Квадрицепс:/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Показати на тілі" }));
    expect(onOpenAtlas).toHaveBeenCalledTimes(1);
    // Сам мʼяз теж веде на карту.
    fireEvent.click(screen.getByRole("button", { name: /^Сідниці:/ }));
    expect(onOpenAtlas).toHaveBeenCalledTimes(2);
  });

  it("без жодного тренування нічого не радить", () => {
    hero.value.rows = [];
    render(<RecoveryFocusCard onOpenAtlas={vi.fn()} />);
    expect(screen.getByText("Історії тренувань ще немає")).toBeInTheDocument();
  });

  it("пояснює, що поганий сон сповільнює відновлення", () => {
    hero.value.rec.wellbeingMult = 1.2;
    render(<RecoveryFocusCard onOpenAtlas={vi.fn()} />);
    expect(screen.getByText(/відновлення повільніше/)).toBeInTheDocument();
  });

  it("межа компетенції видима без тапу, аноніму немає ноти про синхронізацію", () => {
    render(<RecoveryFocusCard onOpenAtlas={vi.fn()} />);
    expect(
      screen.getByText("Орієнтовна оцінка без медичних висновків"),
    ).toBeVisible();
    expect(screen.queryByText(/Порада з неповних даних/)).toBeNull();
  });
});
