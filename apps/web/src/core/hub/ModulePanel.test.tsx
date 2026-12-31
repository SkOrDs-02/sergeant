// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { isFinykBalanceHidden } from "@finyk/lib/balanceVisibility";
import { ModulePanel } from "./ModulePanel";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";

vi.mock("@shared/lib/storage/storage", () => ({ safeReadStringLS: vi.fn() }));
vi.mock("@finyk/lib/balanceVisibility", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isFinykBalanceHidden: vi.fn(() => false),
}));
afterEach(cleanup);
beforeEach(() => {
  vi.mocked(isFinykBalanceHidden).mockReturnValue(false);
  vi.mocked(safeReadStringLS).mockReturnValue(
    JSON.stringify({
      dayKey: getKyivDayKey(Date.now()),
      todaySpent: 1234,
      weekWorkouts: 3,
      todayDone: 2,
      todayTotal: 4,
      todayCal: 1500,
      calGoal: 2000,
    }),
  );
});

it("після покупки озвучує і модуль, і дію без повтору суми", () => {
  render(
    <ModulePanel
      showingPurchase
      activeModules={["finyk", "routine", "nutrition", "fizruk"]}
    />,
  );
  for (const name of [
    "Фінік: Відкрити",
    "Рутина: Додати звичку",
    "Їжа: Записати їжу",
    "Фізрук: Почати тренування",
  ]) {
    expect(screen.getByRole("button", { name })).toBeVisible();
  }
  expect(screen.queryByText(/₴/)).toBeNull();
});
it("не повторює витрати дня, коли їх уже показує hero", () => {
  render(<ModulePanel spendInHero activeModules={["finyk", "routine"]} />);
  const finance = screen.getByRole("button", {
    name: "Перейти до модуля Фінік",
  });
  expect(finance).toHaveTextContent(/^Фінік$/);
  expect(screen.getByText("2/4")).toBeVisible();
});

describe("ModulePanel money privacy", () => {
  it("маскує тільки фінансовий показник та відновлює його після явного показу сум", () => {
    vi.mocked(isFinykBalanceHidden).mockReturnValue(true);
    const { rerender } = render(
      <ModulePanel
        activeModules={["finyk", "fizruk", "routine", "nutrition"]}
      />,
    );
    const finance = screen.getByRole("button", {
      name: "Перейти до модуля Фінік",
    });
    expect(finance).toHaveTextContent("••••");
    expect(finance).not.toHaveTextContent(/1\s234/);
    expect(
      screen.getByRole("button", { name: "Перейти до модуля Фізрук" }),
    ).toHaveTextContent("3 трен. за тиж.");
    expect(
      screen.getByRole("button", { name: "Перейти до модуля Рутина" }),
    ).toHaveTextContent("2/4");
    vi.mocked(isFinykBalanceHidden).mockReturnValue(false);
    rerender(
      <ModulePanel
        activeModules={["finyk", "fizruk", "routine", "nutrition"]}
        storageBump={1}
      />,
    );
    expect(finance).toHaveTextContent(/1\s234/);
    expect(within(finance).queryByText("••••")).not.toBeInTheDocument();
  });
});

describe("ModulePanel day rollover", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Писач на хабі не перепише знімок о півночі, якщо кеші холодні, тож
  // панель сама має перестати показувати вчорашні витрати.
  it("о київській півночі ховає вчорашню суму Фініка без запису в сховище", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T21:55:00Z")); // 23:55 Київ
    vi.mocked(safeReadStringLS).mockReturnValue(
      JSON.stringify({ dayKey: "2026-12-14", todaySpent: 1234 }),
    );
    render(<ModulePanel activeModules={["finyk"]} />);
    const row = () =>
      screen.getByRole("button", { name: "Перейти до модуля Фінік" });
    expect(row().textContent).toMatch(/1\s?234/);

    act(() => {
      vi.advanceTimersByTime(10 * 60 * 1000); // 00:05 Київ наступного дня
    });
    expect(row().textContent).not.toMatch(/1\s?234/);
  });
});

it("shows only selected modules and follows settings changes", () => {
  const { rerender } = render(<ModulePanel activeModules={["finyk"]} />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(screen.queryByText("Рутина")).toBeNull();
  rerender(<ModulePanel activeModules={["routine"]} />);
  expect(screen.queryByText("Фінік")).toBeNull();
  expect(screen.getByText("Рутина")).toBeVisible();
  rerender(<ModulePanel activeModules={[]} />);
  expect(screen.queryByRole("navigation")).toBeNull();
});
