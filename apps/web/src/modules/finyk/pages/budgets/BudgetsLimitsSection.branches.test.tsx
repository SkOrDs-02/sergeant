/** @vitest-environment jsdom */
/**
 * Branch-focused coverage for BudgetsLimitsSection — collapse toggle,
 * empty state, limit cards, proactive-advice dismiss, edit/delete wiring.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Budget, LimitBudget } from "@sergeant/finyk-domain/domain/types";
import type { BudgetsLimitsSectionProps } from "./BudgetsLimitsSection";

vi.mock("../../components/budgets/LimitBudgetCard", () => ({
  LimitBudgetCard: ({
    budget,
    isEditing,
    proactiveText,
    onDismissAdvice,
    onBeginEdit,
    onSave,
    onCancel,
    onDelete,
  }: {
    budget: { id: string; categoryId?: string };
    isEditing: boolean;
    proactiveText?: string | null;
    onDismissAdvice?: (() => void) | null;
    onBeginEdit: () => void;
    onSave: (draft: {
      limit: number;
      period: "month" | "week" | "one_time";
      categoryIds: string[];
    }) => void;
    onCancel: () => void;
    onDelete: () => void;
  }) => (
    <div
      data-testid={`limit-card-${budget.categoryId ?? budget.id}`}
      data-editing={String(isEditing)}
    >
      {proactiveText ? (
        <span data-testid="proactive-text">{proactiveText}</span>
      ) : null}
      {proactiveText && onDismissAdvice ? (
        <button type="button" onClick={onDismissAdvice}>
          dismiss-advice
        </button>
      ) : null}
      <button type="button" onClick={onBeginEdit}>
        begin-edit-{budget.categoryId ?? budget.id}
      </button>
      <button
        type="button"
        onClick={() =>
          onSave({ limit: 4500, period: "month", categoryIds: ["food"] })
        }
      >
        change-limit-{budget.categoryId ?? budget.id}
      </button>
      <button
        type="button"
        onClick={() =>
          onSave({
            limit: 4500,
            period: "month",
            categoryIds: [budget.categoryId ?? ""],
          })
        }
      >
        change-amount-only-{budget.categoryId ?? budget.id}
      </button>
      <button
        type="button"
        onClick={() =>
          onSave({ limit: 4500, period: "one_time", categoryIds: ["food"] })
        }
      >
        change-period-{budget.categoryId ?? budget.id}
      </button>
      <button
        type="button"
        onClick={() =>
          onSave({
            limit: 4500,
            period: "month",
            categoryIds: ["food", "transport"],
          })
        }
      >
        change-categories-{budget.categoryId ?? budget.id}
      </button>
      <button type="button" onClick={onCancel}>
        save-{budget.categoryId ?? budget.id}
      </button>
      <button type="button" onClick={onDelete}>
        delete-{budget.categoryId ?? budget.id}
      </button>
    </div>
  ),
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: vi.fn((_toast, opts) => {
    const btn = document.createElement("button");
    btn.setAttribute("data-testid", "undo-limit-btn");
    btn.textContent = "undo-limit";
    btn.addEventListener("click", opts.onUndo);
    document.body.appendChild(btn);
  }),
}));

import { BudgetsLimitsSection } from "./BudgetsLimitsSection";

const MONTH_START = new Date("2026-06-01T00:00:00Z");
const TOAST = vi.fn() as unknown as ReturnType<
  typeof import("@shared/hooks/useToast").useToast
>;

function makeLimit(id: string, categoryId: string): LimitBudget {
  return {
    id,
    type: "limit",
    categoryId,
    limit: 5000,
  } as unknown as LimitBudget;
}

function buildProps(
  overrides: Partial<BudgetsLimitsSectionProps> = {},
): BudgetsLimitsSectionProps {
  return {
    limitsOpen: false,
    toggleLimits: vi.fn(),
    monthStart: MONTH_START,
    now: new Date("2026-06-15T09:00:00Z"),
    limitBudgets: [],
    budgets: [] as Budget[],
    setBudgets: vi.fn(),
    editIdx: null,
    setEditIdx: vi.fn(),
    customCategories: [],
    calcSpent: () => 1200,
    calcBreakdown: () => [],
    proactiveItems: [],
    proactiveAdvice: {},
    proactiveLoading: {},
    dismissedAdvice: {},
    dismissAdvice: vi.fn(),
    highlightedCategoryId: null,
    limitCardRefs: { current: new Map() },
    toast: TOAST,
    ...overrides,
  };
}

function makeProactiveItem(
  categoryKey: string,
): import("./budgetsLib").ProactiveItem {
  return {
    categoryKey,
    monthKey: "2026-06",
    catLabel: "Продукти",
    spent: 1200,
    limit: 5000,
    remaining: 3800,
    pct: 24,
    daysRemaining: 15,
  };
}

describe("BudgetsLimitsSection (branches)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document
      .querySelectorAll('[data-testid="undo-limit-btn"]')
      .forEach((el) => el.remove());
  });

  it("згорнута шапка каже, скільки лімітів перевищено", () => {
    const limits = [makeLimit("l1", "food"), makeLimit("l2", "cafe")];
    const { rerender } = render(
      <BudgetsLimitsSection
        {...buildProps({
          limitBudgets: limits,
          calcSpent: (b) => (b.id === "l2" ? 5550 : 1200),
        })}
      />,
    );
    const btn = screen.getByRole("button", { name: /Ліміти/i });
    expect(btn).toHaveTextContent("1 перевищено");

    rerender(
      <BudgetsLimitsSection
        {...buildProps({ limitBudgets: limits, calcSpent: () => 1200 })}
      />,
    );
    expect(screen.queryByText(/перевищено/)).toBeNull();
  });

  it("renders collapsed header with aria-expanded=false", () => {
    render(<BudgetsLimitsSection {...buildProps()} />);
    const btn = screen.getByRole("button", { name: /Ліміти/i });
    expect(btn).toHaveAttribute("aria-expanded", "false");
  });

  // Регресія з browser-QA 2026-09-02: заголовок форматував київський інстант
  // у таймзоні хоста, тож на пристрої західніше Києва показував ПОПЕРЕДНІЙ
  // місяць, поки «Транзакції» й «Аналітика» показували правильний. Vitest
  // пінить `TZ: "UTC"` (vitest.config), тобто саме той випадок.
  it("labels the month in Europe/Kyiv, not in the host timezone", () => {
    // Київська північ 1 вересня 2026 — це 21:00 UTC 31 серпня.
    const kyivSeptemberStart = new Date("2026-08-31T21:00:00Z");
    render(
      <BudgetsLimitsSection
        {...buildProps({ monthStart: kyivSeptemberStart })}
      />,
    );
    const btn = screen.getByRole("button", { name: /Ліміти/i });
    expect(btn.textContent).toContain("вересень");
    expect(btn.textContent).not.toContain("серпень");
  });

  it("calls toggleLimits when the header is clicked", () => {
    const props = buildProps();
    render(<BudgetsLimitsSection {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Ліміти/i }));
    expect(props.toggleLimits).toHaveBeenCalledTimes(1);
  });

  it("shows limit count badge when limits exist", () => {
    const limits = [makeLimit("b1", "food"), makeLimit("b2", "transport")];
    render(
      <BudgetsLimitsSection
        {...buildProps({ limitBudgets: limits, budgets: limits as Budget[] })}
      />,
    );
    expect(screen.getByText("(2)")).toBeInTheDocument();
  });

  it("shows empty state when open with no limits", () => {
    render(<BudgetsLimitsSection {...buildProps({ limitsOpen: true })} />);
    expect(screen.getByText("Поки немає лімітів")).toBeInTheDocument();
  });

  it("does not show empty state when section is closed", () => {
    render(<BudgetsLimitsSection {...buildProps({ limitsOpen: false })} />);
    expect(screen.queryByText("Поки немає лімітів")).toBeNull();
  });

  it("renders limit cards when open", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
        })}
      />,
    );
    expect(screen.getByTestId("limit-card-food")).toBeInTheDocument();
  });

  it("onBeginEdit sets editIdx to the limit global index", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setEditIdx = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("begin-edit-food"));
    expect(setEditIdx).toHaveBeenCalledWith(0);
  });

  it("matches normalized limit copies by id and edits only the selected card", () => {
    const storedFood = makeLimit("b1", "food");
    const storedTransport = makeLimit("b2", "transport");
    const normalizedFood = { ...storedFood } as LimitBudget;
    const normalizedTransport = { ...storedTransport } as LimitBudget;
    const budgets = [storedFood, storedTransport] as unknown as Budget[];
    const setEditIdx = vi.fn();

    const { rerender } = render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [normalizedFood, normalizedTransport],
          budgets,
          setEditIdx,
        })}
      />,
    );

    fireEvent.click(screen.getByText("begin-edit-transport"));
    expect(setEditIdx).toHaveBeenCalledWith(1);

    rerender(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [normalizedFood, normalizedTransport],
          budgets,
          editIdx: 1,
          setEditIdx,
        })}
      />,
    );
    expect(screen.getByTestId("limit-card-food")).toHaveAttribute(
      "data-editing",
      "false",
    );
    expect(screen.getByTestId("limit-card-transport")).toHaveAttribute(
      "data-editing",
      "true",
    );
  });

  it("onSave updates the limit amount", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-limit-food"));
    expect(setBudgets).toHaveBeenCalled();
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    expect(updater(budgets)[0]).toMatchObject({ limit: 4500 });
    expect(setBudgets).toHaveBeenCalledTimes(1);
  });

  it("onSave with a new category set rewrites categoryId, categoryIds and taxonomy version", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-categories-food"));
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    expect(updater(budgets)[0]).toMatchObject({
      categoryId: "food",
      categoryIds: ["food", "transport"],
      categoryTaxonomyVersion: 2,
    });
  });

  it("зміна лише суми у старому ліміті «Покупки» не пише версію 2 і лишає охоплення «Техніки»", () => {
    // Ліміт зі старої таксономії: без `categoryTaxonomyVersion`, тож «Покупки»
    // досі рахують і техніку (`preservePreCutoverTechCategory`). Запис версії 2
    // мовчки звузив би охоплення.
    const limit = makeLimit("b1", "shopping");
    const budgets = [limit] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-amount-only-shopping"));
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    const saved = updater(budgets)[0] as unknown as Record<string, unknown>;
    expect(saved).toMatchObject({ limit: 4500, categoryId: "shopping" });
    expect(saved).not.toHaveProperty("categoryTaxonomyVersion");
    expect(saved).not.toHaveProperty("categoryIds");
  });

  it("onSave stores one-time limits with a creation timestamp", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setBudgets = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setBudgets,
        })}
      />,
    );
    fireEvent.click(screen.getByText("change-period-food"));
    const updater = setBudgets.mock.calls[0]![0] as (bs: Budget[]) => Budget[];
    const updated = updater(budgets)[0] as LimitBudget;
    expect(updated).toMatchObject({ period: "one_time" });
    expect(updated.createdAt).toEqual(expect.any(String));
  });

  it("onCancel clears edit mode without writing", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setEditIdx = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("save-food"));
    expect(setEditIdx).toHaveBeenCalledWith(null);
  });

  it("onDelete removes the limit and exposes undo", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const setBudgets = vi.fn();
    const setEditIdx = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          setBudgets,
          setEditIdx,
        })}
      />,
    );
    fireEvent.click(screen.getByText("delete-food"));
    expect(setBudgets).toHaveBeenCalled();
    expect(setEditIdx).toHaveBeenCalledWith(null);
    const deleteUpdater = setBudgets.mock.calls[0]![0] as (
      bs: Budget[],
    ) => Budget[];
    expect(deleteUpdater(budgets)).toEqual([]);
    expect(screen.getByTestId("undo-limit-btn")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("undo-limit-btn"));
    const undoUpdater = setBudgets.mock.calls[1]![0] as (
      bs: Budget[],
    ) => Budget[];
    expect(undoUpdater([])).toEqual([limit]);
  });

  it("dismisses proactive advice when monthKey and advice text exist", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const dismissAdvice = vi.fn();
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          proactiveItems: [makeProactiveItem("food")],
          proactiveAdvice: { food: "Зменши витрати" },
          dismissAdvice,
        })}
      />,
    );
    fireEvent.click(screen.getByText("dismiss-advice"));
    expect(dismissAdvice).toHaveBeenCalledWith(
      "food",
      "2026-06",
      "Зменши витрати",
    );
  });

  // PR-F3 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): порада моделі
  // приходить із сумами з промпту, і під «Приховати суми» вона їх показувала.
  it("masks amounts inside proactive advice when showBalance=false", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const advice = "Залишок 1 200 ₴, тримай до 60 ₴ на день.";
    const props = buildProps({
      limitsOpen: true,
      limitBudgets: [limit],
      budgets,
      proactiveItems: [makeProactiveItem("food")],
      proactiveAdvice: { food: advice },
    });
    const { unmount } = render(
      <BudgetsLimitsSection {...props} showBalance={false} />,
    );
    expect(screen.getByTestId("proactive-text")).toHaveTextContent(
      "Залишок ••••, тримай до •••• на день.",
    );
    unmount();

    render(<BudgetsLimitsSection {...props} />);
    expect(screen.getByTestId("proactive-text")).toHaveTextContent(advice);
  });

  it("hides proactive text when advice was dismissed", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          proactiveItems: [makeProactiveItem("food")],
          proactiveAdvice: { food: "Зменши витрати" },
          dismissedAdvice: { "2026-06_food": "Зменши витрати" },
        })}
      />,
    );
    expect(screen.queryByTestId("proactive-text")).toBeNull();
    expect(screen.queryByText("dismiss-advice")).toBeNull();
  });

  it("registers limit card refs for deep-link scroll targets", () => {
    const limit = makeLimit("b1", "food");
    const budgets = [limit] as unknown as Budget[];
    const limitCardRefs = { current: new Map<string, HTMLDivElement | null>() };
    render(
      <BudgetsLimitsSection
        {...buildProps({
          limitsOpen: true,
          limitBudgets: [limit],
          budgets,
          highlightedCategoryId: "food",
          limitCardRefs,
        })}
      />,
    );
    expect(limitCardRefs.current.get("food")).toBeInstanceOf(HTMLDivElement);
  });
});
