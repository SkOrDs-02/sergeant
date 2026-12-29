// @vitest-environment jsdom
import { useState } from "react";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GoalBudgetCard } from "./GoalBudgetCard";

const baseBudget = {
  id: "g-1",
  type: "goal" as const,
  emoji: "🏖",
  name: "Відпустка",
  targetAmount: 10000,
  targetDate: "2026-12-31",
};

const openDetails = () =>
  fireEvent.click(screen.getByRole("button", { name: /Деталі цілі/ }));

describe("GoalBudgetCard", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the goal name, amounts and progress percent in read mode", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Відпустка/)).toBeInTheDocument();
    openDetails();
    expect(screen.getByText(/40%/)).toBeInTheDocument();
    expect(screen.getByText(/120/)).toBeInTheDocument();
  });

  it("shows 'Без дедлайну' when daysLeft is null", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={null}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    openDetails();
    expect(screen.getByText(/Без дедлайну/)).toBeInTheDocument();
  });

  it("shows the expired marker when daysLeft is not positive", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={-2}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    openDetails();
    expect(screen.getByText(/Термін минув/)).toBeInTheDocument();
  });

  it("renders a monthly label when provided", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        monthlyLabel="≈ 500 ₴ / міс"
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    openDetails();
    expect(screen.getByText("≈ 500 ₴ / міс")).toBeInTheDocument();
  });

  it("shows the jar/manual breakdown only when both sources contributed", () => {
    const { rerender } = render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        fromJar={3000}
        fromContributions={1000}
        linkedJarLabel="На відпустку"
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    openDetails();
    expect(screen.getByText(/з банки/)).toBeInTheDocument();
    expect(screen.getByText(/вручну/)).toBeInTheDocument();

    rerender(
      <GoalBudgetCard
        budget={baseBudget}
        saved={3000}
        pct={30}
        daysLeft={120}
        fromJar={3000}
        fromContributions={0}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/з банки/)).not.toBeInTheDocument();
  });

  // PR-F3 (founder-UX audit wave 6, «Чесність показників»): the card never
  // accepted `showBalance`, so a hidden goal's saved/target amounts, its
  // jar/manual breakdown, and its contribution history stayed visible.
  it("masks saved/target, breakdown, and contribution history when showBalance=false", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        fromJar={3000}
        fromContributions={1000}
        linkedJarLabel="На відпустку"
        contributions={[
          { id: "c1", amountUah: 1000, date: "2026-07-01", note: "Аванс" },
        ]}
        isEditing={false}
        showBalance={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/4\s?000/)).not.toBeInTheDocument();
    expect(screen.queryByText(/10\s?000/)).not.toBeInTheDocument();
    openDetails();
    fireEvent.click(screen.getByText("Історія (1)"));
    expect(screen.queryByText(/1\s?000/)).not.toBeInTheDocument();
    expect(screen.getAllByText("••••").length).toBeGreaterThanOrEqual(3);
  });

  it("fires onBeginEdit from the details", () => {
    const onBeginEdit = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing={false}
        onBeginEdit={onBeginEdit}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    openDetails();
    fireEvent.click(screen.getByText("Редагувати ціль"));
    expect(onBeginEdit).toHaveBeenCalledTimes(1);
  });

  it("renders the edit form (no more editable saved-amount field) and fires save / delete", () => {
    const onSave = vi.fn();
    const onDelete = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={onDelete}
      />,
    );
    expect(screen.queryByLabelText("Відкладено")).not.toBeInTheDocument();
    const target = screen.getByLabelText("Сума цілі");
    fireEvent.change(target, { target: { value: "12000" } });
    // Сума живе в локальній чернетці й іде нагору лише на «Зберегти».
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ targetAmount: 12000, name: baseBudget.name }),
    );
    fireEvent.click(screen.getByText("Видалити"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it.each(["1970-01-01", ""])(
    "blocks a date before the hard limit and accepts the replacement %j",
    (replacement) => {
      const onSave = vi.fn();
      render(
        <GoalBudgetCard
          budget={baseBudget}
          saved={4000}
          pct={40}
          daysLeft={120}
          isEditing
          onBeginEdit={vi.fn()}
          onSave={onSave}
          onCancel={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
      const date = screen.getByLabelText("Дата завершення");
      const save = screen.getByRole("button", { name: "Зберегти" });
      fireEvent.change(date, { target: { value: "1969-12-31" } });
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Дата поза допустимим діапазоном.",
      );
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(onSave).not.toHaveBeenCalled();

      fireEvent.change(date, { target: { value: replacement } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(save).toBeEnabled();
      fireEvent.click(save);
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ targetDate: replacement }),
      );
    },
  );

  it("редагування цілі приймає лише цілі гривні, як і створення", () => {
    const onSave = vi.fn();
    render(
      <GoalBudgetCard
        budget={{ ...baseBudget, targetAmount: 10000.5 }}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    // Наявне дробове значення показано як є; змінити лише назву можна.
    const target = screen.getByLabelText("Сума цілі");
    expect((target as HTMLInputElement).value.replace(/\s/g, "")).toBe(
      "10000.5",
    );
    fireEvent.change(screen.getByLabelText("Назва цілі"), {
      target: { value: "Море" },
    });
    expect(screen.getByText("Зберегти")).toBeEnabled();
    // Нове значення з копійками - помилка вводу, зберегти не можна.
    fireEvent.change(target, { target: { value: "700,50" } });
    expect(
      screen.getByText("Сума в цілих гривнях, без копійок."),
    ).toBeInTheDocument();
    expect(screen.getByText("Зберегти")).toBeDisabled();
    fireEvent.change(target, { target: { value: "700" } });
    expect(screen.getByText("Зберегти")).toBeEnabled();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ targetAmount: 700, name: "Море" }),
    );
  });

  it("shows a jar dropdown in edit mode only when jars are available", () => {
    const onSave = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing
        jars={[{ id: "jar-1", label: "На відпустку" }]}
        linkedJarId=""
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const select = screen.getByLabelText("Банка Monobank");
    fireEvent.change(select, { target: { value: "jar-1" } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ linkedJarId: "jar-1" }),
    );
  });

  it("adds a contribution via the Поповнити inline form", () => {
    const onAddContribution = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onAddContribution={onAddContribution}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Поповнити"));
    fireEvent.change(screen.getByLabelText("Сума поповнення"), {
      target: { value: "500" },
    });
    fireEvent.change(screen.getByLabelText("Нотатка (необовʼязково)"), {
      target: { value: "Готівка" },
    });
    fireEvent.click(screen.getByText("Додати"));
    expect(onAddContribution).toHaveBeenCalledWith(500, "Готівка");
  });

  it("does not add a contribution with a non-positive amount", () => {
    const onAddContribution = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={4000}
        pct={40}
        daysLeft={120}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onAddContribution={onAddContribution}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Поповнити"));
    fireEvent.click(screen.getByText("Додати"));
    expect(onAddContribution).not.toHaveBeenCalled();
  });

  it("shows a collapsed-by-default history list with a delete action per entry", () => {
    const onDeleteContribution = vi.fn();
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={1500}
        pct={15}
        daysLeft={120}
        contributions={[
          { id: "c1", amountUah: 1000, date: "2026-07-01", note: "Аванс" },
          { id: "c2", amountUah: 500, date: "2026-07-15" },
        ]}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onDeleteContribution={onDeleteContribution}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Аванс/)).not.toBeInTheDocument();
    openDetails();
    fireEvent.click(screen.getByText("Історія (2)"));
    expect(screen.getByText(/Аванс/)).toBeInTheDocument();
    const deleteButtons = screen.getAllByRole("button", {
      name: /Видалити поповнення/,
    });
    fireEvent.click(deleteButtons[0]!);
    expect(onDeleteContribution).toHaveBeenCalledTimes(1);
  });

  it("fires the goal-completed celebration when progress hits 100%", () => {
    render(
      <GoalBudgetCard
        budget={baseBudget}
        saved={10000}
        pct={100}
        daysLeft={10}
        isEditing={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    // The celebration modal renders its "Ціль закрито" description.
    expect(screen.getByText(/Ціль закрито/)).toBeInTheDocument();
  });

  it("does not repeat a completed-goal celebration after the card remounts", () => {
    const props = {
      budget: baseBudget,
      saved: 10000,
      pct: 100,
      daysLeft: 10,
      isEditing: false,
      onBeginEdit: vi.fn(),
      onSave: vi.fn(),
      onCancel: vi.fn(),
      onDelete: vi.fn(),
    };
    const firstRender = render(<GoalBudgetCard {...props} />);

    expect(screen.getByText(/Ціль закрито/)).toBeInTheDocument();
    firstRender.unmount();
    render(<GoalBudgetCard {...props} />);

    expect(screen.queryByText(/Ціль закрито/)).not.toBeInTheDocument();
  });

  // Регресія аудиту 2026-10-01 (ux-04): `onChangeTarget` летів на кожен
  // символ, pct перераховувався від недописаної суми («4» при накопиченому
  // 3000), святкування «Ціль закрито» спрацьовувало і забирало фокус, а в
  // стан/синк потрапляло 4 ₴ замість 4000 ₴. Обгортка рахує pct так само,
  // як сторінка бюджетів — від поточного `targetAmount` у стані.
  describe("редагування суми цілі (чернетка)", () => {
    const SAVED = 3000;

    function Harness({
      onChangeTarget,
      onSave,
    }: {
      onChangeTarget: (n: number) => void;
      onSave: () => void;
    }) {
      const [target, setTarget] = useState(5000);
      const [editing, setEditing] = useState(true);
      return (
        <GoalBudgetCard
          budget={{ ...baseBudget, targetAmount: target }}
          saved={SAVED}
          pct={Math.min(100, Math.round((SAVED / target) * 100))}
          daysLeft={null}
          isEditing={editing}
          onBeginEdit={() => setEditing(true)}
          onSave={(draft) => {
            onChangeTarget(draft.targetAmount);
            setTarget(draft.targetAmount);
            onSave();
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
          onDelete={vi.fn()}
        />
      );
    }

    it("набір «4000» не святкує, не пише проміжні значення, а «Зберегти» пише 4000 рівно раз", () => {
      const onChangeTarget = vi.fn();
      const onSave = vi.fn();
      render(<Harness onChangeTarget={onChangeTarget} onSave={onSave} />);
      const input = screen.getByLabelText("Сума цілі");
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "4" } });
      fireEvent.change(input, { target: { value: "40" } });
      fireEvent.change(input, { target: { value: "400" } });
      fireEvent.change(input, { target: { value: "4000" } });

      expect(screen.queryByText(/Ціль закрито/)).not.toBeInTheDocument();
      expect(onChangeTarget).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText("Зберегти"));
      expect(onChangeTarget).toHaveBeenCalledTimes(1);
      expect(onChangeTarget).toHaveBeenCalledWith(4000);
      expect(onSave).toHaveBeenCalledTimes(1);
      // 3000 / 4000 = 75% — ціль не досягнута, святкування немає.
      expect(screen.queryByText(/Ціль закрито/)).not.toBeInTheDocument();
    });

    it("не дає зберегти порожню або нульову суму", () => {
      const onChangeTarget = vi.fn();
      const onSave = vi.fn();
      render(<Harness onChangeTarget={onChangeTarget} onSave={onSave} />);
      const input = screen.getByLabelText("Сума цілі");
      fireEvent.change(input, { target: { value: "" } });
      const save = screen.getByText("Зберегти").closest("button")!;
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(onChangeTarget).not.toHaveBeenCalled();
      expect(onSave).not.toHaveBeenCalled();
    });

    it("порожню назву зберегти не можна, «Скасувати» повертає без запису", () => {
      const onSave = vi.fn();
      const onCancel = vi.fn();
      render(
        <GoalBudgetCard
          budget={baseBudget}
          saved={1000}
          pct={10}
          daysLeft={null}
          isEditing
          onBeginEdit={vi.fn()}
          onSave={onSave}
          onCancel={onCancel}
          onDelete={vi.fn()}
        />,
      );
      fireEvent.change(screen.getByLabelText("Назва цілі"), {
        target: { value: "   " },
      });
      expect(screen.getByText("Введи назву цілі")).toBeInTheDocument();
      expect(screen.getByText("Зберегти")).toBeDisabled();
      // Зі стертою сумою єдина дорога не «Видалити»: є «Скасувати».
      fireEvent.change(screen.getByLabelText("Сума цілі"), {
        target: { value: "" },
      });
      fireEvent.click(screen.getByText("Скасувати"));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onSave).not.toHaveBeenCalled();
    });

    it("не святкує, поки картка в режимі редагування, навіть якщо pct уже 100", () => {
      render(
        <GoalBudgetCard
          budget={baseBudget}
          saved={10000}
          pct={100}
          daysLeft={10}
          isEditing
          onBeginEdit={vi.fn()}
          onSave={vi.fn()}
          onCancel={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
      expect(screen.queryByText(/Ціль закрито/)).not.toBeInTheDocument();
    });
  });
});
