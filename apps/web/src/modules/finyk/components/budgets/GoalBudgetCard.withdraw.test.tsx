// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GoalBudgetCard } from "./GoalBudgetCard";
import { __resetBalanceFirstPaintMirrorForTests } from "../../lib/balanceVisibility";

const budget = {
  id: "g-1",
  type: "goal" as const,
  name: "Відпустка",
  targetAmount: 10000,
  targetDate: "2027-12-31",
};

const noop = vi.fn();
function renderCard(
  props: Partial<React.ComponentProps<typeof GoalBudgetCard>>,
) {
  const view = render(
    <GoalBudgetCard
      budget={budget}
      saved={2000}
      pct={20}
      daysLeft={120}
      isEditing={false}
      onBeginEdit={noop}
      onSave={noop}
      onCancel={noop}
      onDelete={noop}
      {...props}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /Деталі цілі/, hidden: true }),
  );
  return view;
}

afterEach(() => {
  vi.useRealTimers();
  __resetBalanceFirstPaintMirrorForTests();
});

describe("GoalBudgetCard: зняття, історія, архів", () => {
  beforeEach(() => {
    localStorage.clear();
    // Підпис дати без року лише для поточного року: фіксуємо «сьогодні».
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 1, 12) });
  });

  it("кнопка «Зняти з цілі» зʼявляється лише коли є що зняти", () => {
    const { unmount } = renderCard({ onWithdraw: vi.fn(), maxWithdraw: 0 });
    expect(screen.queryByText("Зняти з цілі")).not.toBeInTheDocument();
    unmount();
    renderCard({ onWithdraw: vi.fn(), maxWithdraw: 800 });
    expect(screen.getByText("Зняти з цілі")).toBeInTheDocument();
  });

  it("зняття більше за відкладене вручну блокується, у межах ліміту йде в onWithdraw", () => {
    const onWithdraw = vi.fn();
    renderCard({ onWithdraw, maxWithdraw: 800 });
    fireEvent.click(screen.getByText("Зняти з цілі"));
    fireEvent.change(screen.getByLabelText("Сума зняття"), {
      target: { value: "900" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Більше, ніж відкладено/,
    );
    expect(screen.getByRole("button", { name: "Зняти" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Сума зняття"), {
      target: { value: "300" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зняти" }));
    expect(onWithdraw).toHaveBeenCalledWith(300, undefined);
  });

  it("історія розрізняє поповнення й зняття, дата людська, aria з сумою", () => {
    renderCard({
      contributions: [
        { id: "a", amountUah: 1000, date: "2026-11-14" },
        { id: "b", amountUah: -300, date: "2026-11-15" },
      ],
    });
    fireEvent.click(screen.getByText("Історія (2)"));
    expect(screen.getByText(/14 листопада · Поповнення/)).toBeInTheDocument();
    expect(screen.getByText(/15 листопада · Зняття/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-11-14/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Видалити зняття 300 ₴ від 15 листопада/,
      }),
    ).toBeInTheDocument();
  });

  it("у режимі приховування aria-label кнопки видалення без суми", () => {
    renderCard({
      showBalance: false,
      contributions: [{ id: "a", amountUah: 1234, date: "2026-11-14" }],
    });
    fireEvent.click(screen.getByText("Історія (1)"));
    const btn = screen.getByRole("button", { name: /Видалити поповнення/ });
    expect(btn.getAttribute("aria-label")).toBe(
      "Видалити поповнення від 14 листопада",
    );
    expect(btn.getAttribute("aria-label")).not.toMatch(/1\s?234/);
  });

  it("у день дедлайну пише «Сьогодні останній день», а не «Термін минув»", () => {
    renderCard({ daysLeft: 0 });
    expect(screen.getByText(/Сьогодні останній день/)).toBeInTheDocument();
    expect(screen.queryByText(/Термін минув/)).not.toBeInTheDocument();
  });

  it("досягнута ціль має «Перенести в архів»; недосягнута не має", () => {
    const onArchive = vi.fn();
    const { unmount } = renderCard({ pct: 40, onArchive });
    expect(screen.queryByText("Перенести в архів")).not.toBeInTheDocument();
    unmount();
    renderCard({ saved: 10000, pct: 100, onArchive });
    fireEvent.click(screen.getByText("Перенести в архів"));
    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("прогрес не показує відʼємного відсотка", () => {
    renderCard({ saved: -500, pct: -5 });
    expect(screen.getByText(/^0% ·/)).toBeInTheDocument();
  });
});
