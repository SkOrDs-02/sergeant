// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LimitBudgetCard } from "./LimitBudgetCard";
import { MonthlyPlanCard, type MonthlyPlan } from "./MonthlyPlanCard";
import { __resetBalanceFirstPaintMirrorForTests } from "../../lib/balanceVisibility";

const baseLimitBudget = {
  id: "limit-food",
  type: "limit" as const,
  categoryId: "food",
  limit: 5000,
  period: "month" as const,
};

function renderMonthlyPlan(
  overrides: Partial<Parameters<typeof MonthlyPlanCard>[0]> = {},
) {
  const onChangeMonthlyPlan = vi.fn();
  render(
    <MonthlyPlanCard
      monthlyPlan={{ income: 30000, expense: 18000, savings: 4000 }}
      onChangeMonthlyPlan={onChangeMonthlyPlan}
      planIncome={30000}
      planExpense={18000}
      planSavings={4000}
      totalExpenseFact={12000}
      factIncome={32000}
      factSavings={5000}
      remaining={6000}
      safePerDay={500}
      pctExpense={67}
      isOver={false}
      daysLeft={12}
      monthGenitive="грудня"
      {...overrides}
    />,
  );
  return { onChangeMonthlyPlan };
}

afterEach(() => {
  __resetBalanceFirstPaintMirrorForTests();
});

describe("LimitBudgetCard", () => {
  it("залишає одну копійку і не округлює витрати до суми ліміту", () => {
    const { container } = render(
      <LimitBudgetCard
        budget={{ ...baseLimitBudget, limit: 1000 }}
        categoryLabel="Продукти"
        spent={999.99}
        pctRaw={99.999}
        remaining={0.01}
        isEditing={false}
        showProactiveAdvice={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("0,01\u202F₴");
    expect(container.textContent).toContain("999,99");
  });

  it("renders warning advice, toggles it, and dismisses it", () => {
    const onBeginEdit = vi.fn();
    const onDismissAdvice = vi.fn();

    render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={4200}
        pctRaw={84}
        remaining={800}
        isEditing={false}
        showProactiveAdvice
        proactiveText="Зменши каву на цьому тижні."
        onDismissAdvice={onDismissAdvice}
        onBeginEdit={onBeginEdit}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText("Продукти")).toBeInTheDocument();
    expect(screen.getByText("Зменши каву на цьому тижні.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Порада Сержанта/ }));
    expect(
      screen.queryByText("Зменши каву на цьому тижні."),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Прибрати" }));
    expect(onDismissAdvice).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Редагувати ліміт/ }));
    expect(onBeginEdit).toHaveBeenCalledTimes(1);
  });

  it("edits a limit in a local draft: nothing is written until «Зберегти»", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const onDelete = vi.fn();

    render(
      <LimitBudgetCard
        budget={{ ...baseLimitBudget, period: "week" }}
        categoryLabel="Продукти"
        spent={100}
        pctRaw={10}
        remaining={4900}
        isEditing
        showProactiveAdvice={false}
        expenseCategoryList={[
          { id: "food", label: "Продукти" },
          { id: "restaurant", label: "Кафе та ресторани" },
        ]}
        existingBudgets={[{ ...baseLimitBudget, period: "week" }]}
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={onCancel}
        onDelete={onDelete}
      />,
    );

    // Без змін «Зберегти» неактивна.
    expect(screen.getByText("Зберегти")).toBeDisabled();

    // Набір «7500» проходить через 7, 75, 750 — і жоден стан не пишеться.
    for (const v of ["7", "75", "750", "7500"]) {
      fireEvent.change(screen.getByLabelText("Ліміт"), {
        target: { value: v },
      });
    }
    fireEvent.change(screen.getByLabelText("Період"), {
      target: { value: "one_time" },
    });
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      limit: 7500,
      period: "one_time",
      categoryIds: ["food"],
    });

    fireEvent.click(screen.getByText("Видалити ліміт"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("blocks saving an emptied limit and lets the user cancel", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={100}
        pctRaw={2}
        remaining={4900}
        isEditing
        showProactiveAdvice={false}
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={onCancel}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Ліміт"), { target: { value: "" } });
    expect(screen.getByText("Зберегти")).toBeDisabled();
    expect(screen.getByText("Введи ліміт більше 0")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Закрити" })[0]!);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("changes the category set with the same picker and rejects an exact duplicate", () => {
    const onSave = vi.fn();
    const other = {
      id: "limit-cafe",
      type: "limit" as const,
      categoryId: "restaurant",
      limit: 2000,
      period: "month" as const,
    };
    render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={100}
        pctRaw={2}
        remaining={4900}
        isEditing
        showProactiveAdvice={false}
        expenseCategoryList={[
          { id: "food", label: "Продукти" },
          { id: "restaurant", label: "Кафе та ресторани" },
          { id: "transport", label: "Транспорт" },
        ]}
        existingBudgets={[baseLimitBudget, other]}
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    // Замінюємо «Продукти» на «Кафе та ресторани»: точний дублікат чужого ліміту.
    fireEvent.click(
      screen.getByRole("button", { name: "Прибрати категорію Продукти" }),
    );
    fireEvent.change(screen.getByLabelText("Обери категорію"), {
      target: { value: "restaurant" },
    });
    expect(
      screen.getByText("Ліміт для цієї категорії вже існує"),
    ).toBeInTheDocument();
    expect(screen.getByText("Зберегти")).toBeDisabled();

    // Додаємо другу: набір {restaurant, transport} унікальний.
    fireEvent.change(screen.getByLabelText("Додай ще категорію"), {
      target: { value: "transport" },
    });
    expect(screen.getByText("Зберегти")).toBeEnabled();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledWith({
      limit: 5000,
      period: "month",
      categoryIds: ["restaurant", "transport"],
    });
  });

  it("редагування ліміту приймає лише цілі гривні, як і створення", () => {
    const onSave = vi.fn();
    const fractional = { ...baseLimitBudget, limit: 700.5 };
    render(
      <LimitBudgetCard
        budget={fractional}
        categoryLabel="Продукти"
        spent={100}
        pctRaw={14}
        remaining={600}
        isEditing
        showProactiveAdvice={false}
        expenseCategoryList={[{ id: "food", label: "Продукти" }]}
        existingBudgets={[fractional]}
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const field = screen.getByLabelText("Ліміт");
    // Наявне дробове значення показано як є, а змінити період можна.
    expect(field).toHaveValue("700.5");
    fireEvent.change(screen.getByLabelText("Період"), {
      target: { value: "week" },
    });
    expect(screen.getByText("Зберегти")).toBeEnabled();
    // Нове значення з копійками - помилка вводу.
    fireEvent.change(field, { target: { value: "800,50" } });
    expect(
      screen.getByText("Сума в цілих гривнях, без копійок."),
    ).toBeInTheDocument();
    expect(screen.getByText("Зберегти")).toBeDisabled();
    fireEvent.change(field, { target: { value: "800" } });
    expect(screen.getByText("Зберегти")).toBeEnabled();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledWith({
      limit: 800,
      period: "week",
      categoryIds: ["food"],
    });
  });

  it("тижневий ліміт на категорію з місячним - не дублікат, а перекриття з попередженням", () => {
    const onSave = vi.fn();
    const monthly = { ...baseLimitBudget, id: "limit-food-m" };
    const weekly = {
      ...baseLimitBudget,
      id: "limit-food-w",
      period: "week" as const,
    };
    render(
      <LimitBudgetCard
        budget={weekly}
        categoryLabel="Продукти"
        spent={100}
        pctRaw={2}
        remaining={4900}
        isEditing
        showProactiveAdvice={false}
        expenseCategoryList={[{ id: "food", label: "Продукти" }]}
        existingBudgets={[monthly, weekly]}
        onBeginEdit={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    // Змінюємо період тижня на місяць: тепер це точний дублікат ліміту `monthly`.
    fireEvent.change(screen.getByLabelText("Період"), {
      target: { value: "month" },
    });
    expect(
      screen.getByText("Ліміт для цієї категорії вже існує"),
    ).toBeInTheDocument();
    expect(screen.getByText("Зберегти")).toBeDisabled();
    // Назад на тиждень: той самий набір, але інший період від `monthly`.
    fireEvent.change(screen.getByLabelText("Період"), {
      target: { value: "one_time" },
    });
    expect(screen.queryByText("Ліміт для цієї категорії вже існує")).toBeNull();
    expect(
      screen.getByText(/витрати йдуть в обидва ліміти/),
    ).toBeInTheDocument();
    expect(screen.getByText("Зберегти")).toBeEnabled();
  });

  it("says «вичерпано» without an amount when spent equals the limit", () => {
    render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={5000}
        pctRaw={100}
        remaining={0}
        isEditing={false}
        showProactiveAdvice={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("вичерпано")).toBeInTheDocument();
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument();
  });

  it("renders over-limit and loading-advice states", () => {
    render(
      <LimitBudgetCard
        budget={{ ...baseLimitBudget, period: "one_time" }}
        categoryLabel={null}
        spent={6500}
        pctRaw={130}
        remaining={-1500}
        isEditing={false}
        showProactiveAdvice
        proactiveLoading
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: /Редагувати ліміт/ });
    expect(row).toHaveTextContent(/–−1\s?500\s?₴/);
    expect(row).toHaveTextContent(/6\s?500 із 5\s?000\s?₴ · одноразово/);
  });

  // Р8 спеки аналітики v2: прогноз за темпом під фактом, лише коли він є.
  it("shows the pace forecast only when it breaks the limit", () => {
    const props = {
      budget: baseLimitBudget,
      categoryLabel: "Продукти",
      spent: 3807.5,
      pctRaw: 76.15,
      remaining: 1192.5,
      isEditing: false,
      showProactiveAdvice: false,
      onBeginEdit: vi.fn(),
      onSave: vi.fn(),
      onCancel: vi.fn(),
      onDelete: vi.fn(),
    };
    const { unmount } = render(
      <LimitBudgetCard {...props} forecast={6009.375} />,
    );
    expect(
      screen.getByText(/за цим темпом буде/).textContent?.replace(/\s/g, ""),
    ).toContain("буде6009₴");
    unmount();

    const within = render(<LimitBudgetCard {...props} forecast={4900} />);
    expect(screen.queryByText(/за цим темпом буде/)).not.toBeInTheDocument();
    within.unmount();
    render(<LimitBudgetCard {...props} forecast={null} />);
    expect(screen.queryByText(/за цим темпом буде/)).not.toBeInTheDocument();
  });

  // PR-F3 (founder-UX audit wave 6, «Чесність показників»): the card never
  // accepted `showBalance` at all, so «Приховати суми» on Overview left the
  // «витрачено / ліміт» line and «Перевищено на» text visible on Планування.
  it("masks the spent/limit line and over-limit text when showBalance=false", () => {
    render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={6500}
        pctRaw={130}
        remaining={-1500}
        isEditing={false}
        showProactiveAdvice={false}
        showBalance={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Редагувати ліміт/ }).textContent,
    ).not.toMatch(/\d/);
    expect(screen.getAllByText("••••").length).toBeGreaterThanOrEqual(2);
  });

  it("masks the combo breakdown row amount when showBalance=false", () => {
    render(
      <LimitBudgetCard
        budget={{
          ...baseLimitBudget,
          categoryIds: ["food", "cafe"],
        }}
        categoryLabel="Продукти + ще 1"
        breakdown={[
          { categoryId: "food", label: "Продукти", spent: 3000 },
          { categoryId: "cafe", label: "Кафе", spent: 1200 },
        ]}
        spent={4200}
        pctRaw={84}
        remaining={800}
        isEditing={false}
        showProactiveAdvice={false}
        showBalance={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.queryByText(/3\s?000/)).not.toBeInTheDocument();
    expect(screen.queryByText(/1\s?200/)).not.toBeInTheDocument();
  });
});

// PR-F8, рішення власника 2026-11-18 (варіант Б): картка ліміту на
// Плануванні фарбує смугу за тією самою шкалою, що Огляд і хаб
// (`limitSignal`: попередження від 80%, перевищення від 100%).
describe("LimitBudgetCard: єдина шкала порогів (PR-F8)", () => {
  function barClass(pctRaw: number): string {
    const { container, unmount } = render(
      <LimitBudgetCard
        budget={baseLimitBudget}
        categoryLabel="Продукти"
        spent={(5000 * pctRaw) / 100}
        pctRaw={pctRaw}
        remaining={Math.max(0, 5000 - (5000 * pctRaw) / 100)}
        isEditing={false}
        showProactiveAdvice={false}
        onBeginEdit={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const bar = container.querySelector("[style*='width']");
    const cls = bar?.className ?? "";
    unmount();
    return cls;
  }

  it("79% — спокійно, 80% — попередження, 100% — перевищення", () => {
    expect(barClass(79)).toContain("bg-finyk");
    expect(barClass(80)).toContain("bg-warning");
    expect(barClass(99)).toContain("bg-warning");
    expect(barClass(100)).toContain("bg-danger");
  });
});

describe("MonthlyPlanCard", () => {
  // Рішення власника 2026-11-25: без плану й доходу «Дефіцит заощаджень»
  // нічого не означає (прогін full-2026-11-25, персона лише з витратами).
  it("не показує «Дефіцит заощаджень» людині без плану й доходу", () => {
    renderMonthlyPlan({
      monthlyPlan: { income: 0, expense: 0, savings: 0 },
      planIncome: 0,
      planExpense: 0,
      planSavings: 0,
      factIncome: 0,
      factSavings: -26257,
    });
    expect(screen.queryByText("Дефіцит заощаджень")).not.toBeInTheDocument();
  });

  it("показує «Дефіцит заощаджень», коли є план або дохід", () => {
    renderMonthlyPlan({ factSavings: -100, firstRunHint: true });
    expect(screen.getByText("Дефіцит заощаджень")).toBeInTheDocument();
  });

  it("opens the plan body, toggles edit mode, and updates each plan input", () => {
    const { onChangeMonthlyPlan } = renderMonthlyPlan();

    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    expect(screen.getByText("План")).toBeInTheDocument();
    // `Money` розкладає суму на тири (знак / гривні / копійки / символ),
    // тож текст розбитий між вузлами і рядковий матчер його не бачить.
    // Звіряємо `textContent` контейнера — так само, як `TxRow.coverage`.
    //
    // AI-DANGER: пробіли тут НЕ звичайні. `\u00a0` — розрядний роздільник
    // від `formatNumberUk`, `\u202f` — вузький нерозривний перед
    // символом валюти (константа `NARROW_NBSP` у `Money`). Написати тут
    // звичайний пробіл — і тест не знайде нічого, хоча на екрані все
    // правильно. Escape-послідовності лишені навмисно видимими.
    expect(
      screen.getByText(
        (_, el) => el?.textContent === "500\u202f\u20b4 на день",
        { selector: "p" },
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Редагувати" }));

    fireEvent.change(screen.getByLabelText("План доходу"), {
      target: { value: "35000" },
    });
    fireEvent.change(screen.getByLabelText("План витрат"), {
      target: { value: "20000" },
    });
    fireEvent.change(screen.getByLabelText("План накопичень"), {
      target: { value: "7000" },
    });

    const updaters = onChangeMonthlyPlan.mock.calls.map(
      ([updater]) => updater as (plan: MonthlyPlan) => MonthlyPlan,
    );
    expect(updaters[0]!({ income: 1, expense: 2, savings: 3 })).toMatchObject({
      income: expect.any(String),
    });
    expect(updaters[1]!({ income: 1, expense: 2, savings: 3 })).toMatchObject({
      expense: expect.any(String),
    });
    expect(updaters[2]!({ income: 1, expense: 2, savings: 3 })).toMatchObject({
      savings: expect.any(String),
    });
  });

  it("starts open on first run and handles an over-budget plan", () => {
    renderMonthlyPlan({
      firstRunHint: true,
      monthlyPlan: null,
      planIncome: 0,
      planExpense: 5000,
      planSavings: 0,
      totalExpenseFact: 6500,
      factIncome: 0,
      factSavings: -500,
      remaining: -1500,
      safePerDay: 0,
      pctExpense: 130,
      isOver: true,
      daysLeft: 5,
    });

    expect(
      screen.getAllByText(
        // Ті самі нерозривні пробіли, що й вище: U+00A0 у розрядах, U+202F перед ₴.
        (_, el) => el?.textContent === "1\u00a0500\u202f\u20b4",
        { selector: "span" },
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Готово" })).toBeInTheDocument();
  });

  it("shows the plan pace forecast under the progress bar", () => {
    renderMonthlyPlan({ forecastExpense: 18750.4 });
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    expect(
      screen.getByText(/За поточним темпом до кінця місяця/).textContent,
    ).toMatch(/~18\s?750/);
  });

  // PR-F3 (founder-UX audit wave 6, «Чесність показників»): the card never
  // accepted `showBalance`, so the collapsed-header pill and the expanded
  // Plan/Fact/Δ grid stayed visible after «Приховати суми» on Overview.
  it("masks the Plan/Fact/Δ grid and safe-per-day line when showBalance=false", () => {
    renderMonthlyPlan({ showBalance: false });
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    // The safe-per-day hint ("500 ₴/день") must not leak.
    expect(screen.queryByText(/на день/)).not.toBeInTheDocument();
    expect(screen.getAllByText("••••").length).toBeGreaterThanOrEqual(2);
  });

  it("masks the collapsed-header summary pill when showBalance=false", () => {
    renderMonthlyPlan({ showBalance: false });
    // Collapsed by default — the header pill is the only visible summary.
    expect(screen.getByText("••••")).toBeInTheDocument();
  });

  it("shows the empty collapsed state for a missing plan", () => {
    renderMonthlyPlan({
      monthlyPlan: null,
      planIncome: 0,
      planExpense: 0,
      planSavings: 0,
      totalExpenseFact: 0,
      factIncome: 0,
      factSavings: 0,
      remaining: 0,
      safePerDay: 0,
      pctExpense: 0,
    });

    expect(screen.getByText("Плану витрат ще немає")).toBeInTheDocument();
  });
});
