/** @vitest-environment jsdom */
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Budget, GoalBudget } from "@sergeant/finyk-domain/domain/types";

vi.mock("../../components/budgets/GoalBudgetCard", () => ({
  GoalBudgetCard: (p: {
    budget: { id: string; name?: string };
    saved: number;
    maxWithdraw?: number;
    contributions?: readonly { id: string; amountUah: number }[];
    onAddContribution?: (n: number) => void;
    onWithdraw?: (n: number) => void;
    onArchive?: () => void;
    onDeleteContribution?: (id: string) => void;
  }) => (
    <div data-testid={`card-${p.budget.id}`}>
      <span data-testid={`saved-${p.budget.id}`}>{p.saved}</span>
      <span data-testid={`max-${p.budget.id}`}>{p.maxWithdraw}</span>
      <span data-testid={`count-${p.budget.id}`}>
        {p.contributions?.length ?? 0}
      </span>
      <button onClick={() => p.onAddContribution?.(500)}>
        add-{p.budget.id}
      </button>
      <button onClick={() => p.onWithdraw?.(200)}>
        withdraw-{p.budget.id}
      </button>
      <button onClick={p.onArchive}>archive-{p.budget.id}</button>
      <button onClick={() => p.onDeleteContribution?.(p.contributions![0]!.id)}>
        del-{p.budget.id}
      </button>
    </div>
  ),
}));

const undo: { fn: (() => void) | null; msg: string } = { fn: null, msg: "" };
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: vi.fn((_t, opts) => {
    undo.fn = opts.onUndo;
    undo.msg = opts.msg;
  }),
}));

import { BudgetsGoalsSection } from "./BudgetsGoalsSection";
import { getGoalBudgets } from "@sergeant/finyk-domain/domain/budget";

const goal = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type: "goal",
    name: `Ціль ${id}`,
    targetAmount: 1000,
    savedAmount: 0,
    contributions: [{ id: `c-${id}`, amountUah: 300, date: "2026-11-01" }],
    ...extra,
  }) as unknown as GoalBudget;

function Harness({ initial }: { initial: Budget[] }) {
  const [budgets, setBudgets] = useState<Budget[]>(initial);
  const [editIdx, setEditIdx] = useState<number | null>(null);
  return (
    <>
      <pre data-testid="state">{JSON.stringify(budgets)}</pre>
      <BudgetsGoalsSection
        goalsOpen
        toggleGoals={vi.fn()}
        goalBudgets={getGoalBudgets(budgets)}
        budgets={budgets}
        setBudgets={setBudgets}
        editIdx={editIdx}
        setEditIdx={setEditIdx}
        now={new Date("2026-11-29T09:00:00Z")}
        toast={vi.fn() as never}
      />
    </>
  );
}

const read = () =>
  JSON.parse(screen.getByTestId("state").textContent ?? "[]") as GoalBudget[];

describe("BudgetsGoalsSection: зняття, видалення з undo, архів", () => {
  beforeEach(() => {
    undo.fn = null;
  });

  it("зняття пишеться відʼємним внеском, прогрес не падає нижче нуля", () => {
    render(<Harness initial={[goal("g1")]} />);
    expect(screen.getByTestId("max-g1").textContent).toBe("300");
    fireEvent.click(screen.getByText("withdraw-g1"));
    const contributions = read()[0]!.contributions;
    expect(contributions.at(-1)!.amountUah).toBe(-200);
    expect(screen.getByTestId("saved-g1").textContent).toBe("100");
  });

  it("видалення внеску показує undo-тост, відкат повертає запис на місце", () => {
    render(<Harness initial={[goal("g1")]} />);
    fireEvent.click(screen.getByText("del-g1"));
    expect(read()[0]!.contributions).toHaveLength(0);
    expect(undo.msg).toBe("Видалено поповнення");
    fireEvent.click(screen.getByText("add-g1"));
    act(() => undo.fn!());
    const ids = read()[0]!.contributions.map((c) => c.id);
    expect(ids[0]).toBe("c-g1");
    expect(ids).toHaveLength(2);
  });

  it("архів: ціль зникає з активних, зʼявляється в «Досягнуті цілі (1)», повернення працює", () => {
    render(<Harness initial={[goal("g1"), goal("g2")]} />);
    fireEvent.click(screen.getByText("archive-g1"));
    expect((read()[0] as { archivedAt?: string }).archivedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    expect(screen.queryByTestId("card-g1")).not.toBeInTheDocument();
    expect(screen.getByTestId("card-g2")).toBeInTheDocument();
    // У заголовку лише активні.
    expect(screen.getByText("(1)", { selector: "span" })).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Досягнуті цілі \(1\)/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Повернути з архіву" }));
    expect("archivedAt" in read()[0]!).toBe(false);
    expect(screen.getByTestId("card-g1")).toBeInTheDocument();
  });

  it("запис без archivedAt активний (старі дані)", () => {
    render(<Harness initial={[goal("old")]} />);
    expect(screen.getByTestId("card-old")).toBeInTheDocument();
    expect(screen.queryByText(/Досягнуті цілі/)).not.toBeInTheDocument();
  });
});
