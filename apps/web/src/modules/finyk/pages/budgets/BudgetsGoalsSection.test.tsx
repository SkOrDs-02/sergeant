/** @vitest-environment jsdom */
/**
 * Coverage tests for BudgetsGoalsSection.
 *
 * The section at 4.76% coverage needs: collapse toggle, empty-state when open,
 * goal list rendering, and the edit/save/delete/changeSaved handler wiring.
 * We mock GoalBudgetCard so only the section's own branches are exercised.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Budget, GoalBudget } from "@sergeant/finyk-domain/domain/types";
import type { BudgetsGoalsSectionProps } from "./BudgetsGoalsSection";

// Mock GoalBudgetCard — the card has its own coverage and heavy deps.
vi.mock("../../components/budgets/GoalBudgetCard", () => ({
  GoalBudgetCard: ({
    budget,
    isEditing,
    onBeginEdit,
    onAddContribution,
    onDeleteContribution,
    onSave,
    onCancel,
    onDelete,
  }: {
    budget: { id: string; name?: string };
    isEditing: boolean;
    onBeginEdit: () => void;
    onAddContribution: (amountUah: number, note?: string) => void;
    onDeleteContribution: (id: string) => void;
    onSave: (draft: {
      name: string;
      targetAmount: number;
      targetDate: string;
      linkedJarId: string;
    }) => void;
    onCancel: () => void;
    onDelete: () => void;
  }) => (
    <div
      data-testid={`goal-card-${budget.id}`}
      data-editing={String(isEditing)}
    >
      <span>{budget.name ?? budget.id}</span>
      <button onClick={onBeginEdit}>begin-edit-{budget.id}</button>
      <button onClick={() => onAddContribution(999, "test")}>
        add-contribution-{budget.id}
      </button>
      <button onClick={() => onDeleteContribution("mig_g1")}>
        delete-contribution-{budget.id}
      </button>
      <button
        onClick={() =>
          onSave({
            name: "Нова назва",
            targetAmount: 12000,
            targetDate: "",
            linkedJarId: "jar-1",
          })
        }
      >
        change-jar-{budget.id}
      </button>
      <button onClick={onCancel}>cancel-{budget.id}</button>
      <button onClick={onDelete}>delete-{budget.id}</button>
    </div>
  ),
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: vi.fn((_toast, opts) => {
    const btn = document.createElement("button");
    btn.setAttribute("data-testid", "undo-goal-btn");
    btn.textContent = "undo-goal";
    btn.addEventListener("click", opts.onUndo);
    document.body.appendChild(btn);
  }),
}));

import { BudgetsGoalsSection } from "./BudgetsGoalsSection";

function makeGoal(id: string): GoalBudget {
  return {
    id,
    type: "goal",
    name: `Goal ${id}`,
    emoji: "🎯",
    targetAmount: 10000,
    savedAmount: 2000,
    targetDate: "2027-01-01",
    // satisfy Budget base
    categoryId: id,
  } as unknown as GoalBudget;
}

const NOW = new Date("2026-06-15T09:00:00Z");
const TOAST = vi.fn() as unknown as ReturnType<
  typeof import("@shared/hooks/useToast").useToast
>;

function buildProps(
  overrides: Partial<BudgetsGoalsSectionProps> = {},
): BudgetsGoalsSectionProps {
  return {
    goalBudgets: [],
    budgets: [] as Budget[],
    setBudgets: vi.fn(),
    editIdx: null,
    setEditIdx: vi.fn(),
    now: NOW,
    toast: TOAST as ReturnType<
      typeof import("@shared/hooks/useToast").useToast
    >,
    ...overrides,
  };
}

describe("BudgetsGoalsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document
      .querySelectorAll('[data-testid="undo-goal-btn"]')
      .forEach((el) => el.remove());
  });

  it("без цілей не займає місця", () => {
    const { container } = render(<BudgetsGoalsSection {...buildProps()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders GoalBudgetCards", () => {
    const goals = [makeGoal("g1"), makeGoal("g2")];
    const budgets = goals as unknown as Budget[];
    render(
      <BudgetsGoalsSection {...buildProps({ goalBudgets: goals, budgets })} />,
    );
    expect(screen.getByTestId("goal-card-g1")).toBeInTheDocument();
    expect(screen.getByTestId("goal-card-g2")).toBeInTheDocument();
  });

  it("onBeginEdit sets editIdx to the goal's global index", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setEditIdx = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("begin-edit-g1"));
    expect(setEditIdx).toHaveBeenCalledWith(0);
  });

  it("onSave sets editIdx to null", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setEditIdx = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          editIdx: 0,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-jar-g1"));
    expect(setEditIdx).toHaveBeenCalledWith(null);
  });

  it("onAddContribution appends a contribution entry (migrating the old savedAmount first)", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("add-contribution-g1"));
    expect(setBudgets).toHaveBeenCalled();
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    const result = updater(budgets) as unknown as GoalBudget[];

    // makeGoal has savedAmount: 2000 and no contributions — migrated first,
    // then the new 999/"test" entry is appended.
    expect(result[0]!.contributions).toHaveLength(2);
    expect(result[0]!.contributions[0]).toMatchObject({
      amountUah: 2000,
      note: "Початковий залишок",
    });
    expect(result[0]!.contributions[1]).toMatchObject({
      amountUah: 999,
      note: "test",
    });
  });

  it("onDeleteContribution filters the entry out (recalculating progress on next render)", () => {
    const goal = {
      ...makeGoal("g1"),
      contributions: [
        { id: "mig_g1", amountUah: 2000, date: "2026-01-01" },
        { id: "c2", amountUah: 500, date: "2026-01-02" },
      ],
    } as unknown as GoalBudget;
    const budgets = [goal] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("delete-contribution-g1"));
    expect(setBudgets).toHaveBeenCalled();
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    const result = updater(budgets) as unknown as GoalBudget[];
    expect(result[0]!.contributions).toEqual([
      { id: "c2", amountUah: 500, date: "2026-01-02" },
    ]);
  });

  it("onSave пише назву, суму, банку й прибирає порожню дату одним оновленням", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-jar-g1"));
    expect(setBudgets).toHaveBeenCalled();
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    const result = updater(budgets);
    expect(result[0]!).toMatchObject({
      name: "Нова назва",
      targetAmount: 12000,
      linkedJarId: "jar-1",
    });
    expect(result[0]!).not.toHaveProperty("targetDate");
    expect(setBudgets).toHaveBeenCalledTimes(1);
  });

  it("onCancel закриває редагування без запису", () => {
    const goal = makeGoal("g1");
    const setBudgets = vi.fn();
    const setEditIdx = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets: [goal] as unknown as Budget[],
          setBudgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("cancel-g1"));
    expect(setEditIdx).toHaveBeenCalledWith(null);
    expect(setBudgets).not.toHaveBeenCalled();
  });

  it("onDelete removes the goal and shows an undo toast", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setBudgets = vi.fn();
    const setEditIdx = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setBudgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("delete-g1"));
    expect(setBudgets).toHaveBeenCalled();
    expect(setEditIdx).toHaveBeenCalledWith(null);
    expect(screen.getByTestId("undo-goal-btn")).toBeInTheDocument();
  });

  it("undo after delete restores the goal at the original index", () => {
    const goal = makeGoal("g1");
    const budgets = [goal] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsGoalsSection
        {...buildProps({
          goalBudgets: [goal],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("delete-g1"));
    fireEvent.click(screen.getByTestId("undo-goal-btn"));
    // Second setBudgets call is the undo-splice; updater must restore the goal
    expect(setBudgets).toHaveBeenCalledTimes(2);
    const undoUpdater = setBudgets.mock.calls[1]![0] as (
      bs: Budget[],
    ) => Budget[];
    const restored = undoUpdater([]);

    expect(restored[0]!).toBe(goal);
  });
});
