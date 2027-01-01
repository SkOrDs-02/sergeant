// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ChecklistNowRows } from "./ChecklistNowRows";
import type { NowItem } from "./nowItems";
import type { UseNowItemsResult } from "./useNowItems";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  navigate: vi.fn(),
  emitHubBus: vi.fn(),
  openHubModuleWithAction: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));
vi.mock("@shared/lib/modules/hubBus", () => ({
  emitHubBus: (...args: unknown[]) => mocks.emitHubBus(...args),
}));
vi.mock("@shared/lib/modules/hubNav", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/lib/modules/hubNav")>()),
  openHubModuleWithAction: (...args: unknown[]) =>
    mocks.openHubModuleWithAction(...args),
}));
vi.mock("../../observability/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../observability/analytics")>()),
  trackEvent: (...args: unknown[]) => mocks.trackEvent(...args),
}));

const { NowPile, promoteDanger, actionLabel } = await import("./NowPile");

function item(over: Partial<NowItem> & { id: string }): NowItem {
  return {
    module: "nutrition",
    priority: 50,
    title: `title ${over.id}`,
    action: { kind: "open_module", module: "nutrition" },
    ...over,
  };
}

function renderPile(
  items: NowItem[],
  onOpenTarget = vi.fn(),
  onCheckHabit?: (habitId: string) => void,
  habitsClosed = false,
) {
  const now: UseNowItemsResult = {
    items,
    check: mocks.check,
    checked: [],
    uncheck: vi.fn(),
    habitsClosed,
  };
  render(
    <MemoryRouter>
      <NowPile
        now={now}
        onOpenTarget={onOpenTarget}
        onCheckHabit={onCheckHabit}
      />
    </MemoryRouter>,
  );
  return onOpenTarget;
}

describe("promoteDanger", () => {
  it("danger пробивається в трійку, порядок усередині груп збережений", () => {
    const list = [
      item({ id: "a", priority: 90 }),
      item({ id: "b", priority: 80 }),
      item({ id: "c", priority: 70 }),
      item({ id: "d", priority: 60, severity: "danger" }),
      item({ id: "e", priority: 50 }),
    ];
    expect(promoteDanger(list, 3).map((i) => i.id)).toEqual(["d", "a", "b"]);
  });

  it("усі danger видно, навіть коли їх більше за межу", () => {
    const list = [
      item({ id: "a" }),
      ...["x", "y", "z"].map((id) => item({ id, severity: "danger" })),
    ];
    expect(promoteDanger(list, 2).map((i) => i.id)).toEqual(["x", "y", "z"]);
  });
});

describe("actionLabel", () => {
  it("називає результат: імперативна дія модуля, відкриття модуля, звіт тижня", () => {
    expect(
      actionLabel(
        item({
          id: "a",
          action: {
            kind: "module_action",
            module: "finyk",
            action: "add_expense",
          },
        }),
      ),
    ).toBe("Додати витрату");
    expect(
      actionLabel(
        item({ id: "b", action: { kind: "open_module", module: "routine" } }),
      ),
    ).toBe("Відкрити Рутину");
    expect(
      actionLabel(item({ id: "c", action: { kind: "open_week_report" } })),
    ).toBe("Відкрити звіт тижня");
  });
});

describe("NowPile", () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) m.mockClear();
  });

  it("порожня купа: один рядок факту без кнопок", () => {
    renderPile([]);
    expect(screen.getByTestId("now-empty")).toHaveTextContent(
      "На сьогодні справ немає.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("закриті звички поруч із попередженням: рядок каже лише про звички", () => {
    renderPile(
      [item({ id: "budget_over_food", module: "finyk", severity: "danger" })],
      vi.fn(),
      undefined,
      true,
    );
    expect(screen.getByTestId("now-empty")).toHaveTextContent(
      "Усі звички на сьогодні закрито.",
    );
    expect(screen.getByTestId("tip-row")).toBeInTheDocument();
  });

  it("порада не має квадрата: рядок веде до дії, хрестик ховає до завтра", () => {
    const items = [item({ id: "a", body: "Сільпо, Uklon" })];
    renderPile(items);
    const row = screen.getByTestId("tip-row");
    expect(row).toHaveTextContent("Сільпо, Uklon");
    expect(within(row).queryByRole("checkbox")).toBeNull();
    expect(
      within(row).getByRole("button", { name: "Відкрити Їжу: title a" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(row).getByRole("button", { name: "Сховати до завтра: title a" }),
    );
    expect(mocks.check).toHaveBeenCalledWith(items[0]);
  });

  it("після хрестика фокус іде на заголовок купи, а не губиться на <body>", () => {
    renderPile([item({ id: "a" })]);
    const hide = screen.getByRole("button", { name: /Сховати до завтра/ });
    hide.focus();
    fireEvent.click(hide);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Зараз" }),
    );
  });

  it("перевищений ліміт сховати не можна: це стан, а не нагадування", () => {
    renderPile([
      item({
        id: "budget_over_food",
        severity: "danger",
        checkbox: { kind: "none" },
        represents: 0,
      }),
    ]);
    expect(screen.queryByRole("button", { name: /Сховати/ })).toBeNull();
  });

  it("дві поради + «Ще N»; хвіст розгортається й згортається тим самим вузлом", () => {
    renderPile(
      [1, 2, 3, 4, 5].map((n) => item({ id: `i${n}`, priority: 100 - n })),
    );
    expect(screen.getAllByTestId("tip-row")).toHaveLength(2);
    const toggle = screen.getByRole("button", { name: "Ще 3" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(screen.getAllByTestId("tip-row")).toHaveLength(5);
    // Розгорнутий хвіст уже нічого не ховає: «Ще N» зникає, «Згорнути»
    // лише доступне імʼя (видимий текст стану забороняє UI-канон).
    const collapse = screen.getByRole("button", { name: "Згорнути" });
    expect(collapse).toBe(toggle);
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Згорнути")).toBeNull();

    fireEvent.click(collapse);
    expect(screen.getAllByTestId("tip-row")).toHaveLength(2);
  });

  it("поради не ховають звичок: справи стоять окремо і всі видимі", () => {
    renderPile([
      item({ id: "a", priority: 90 }),
      item({ id: "b", priority: 80 }),
      item({ id: "c", priority: 70 }),
      item({
        id: "routine_habit_now_h1",
        title: "Вода",
        priority: 65,
        checkbox: { kind: "habit", habitId: "h1" },
      }),
      item({
        id: "routine_habits_now_more",
        title: "Ще 2 звички на сьогодні",
        priority: 65,
        checkbox: { kind: "none" },
        represents: 2,
      }),
    ]);
    expect(screen.getAllByTestId("now-row").map((r) => r.textContent)).toEqual([
      "Вода",
      "Ще 2 звички на сьогодні",
    ]);
    // Лічильник рахує звички, а не рядки.
    expect(screen.getByText("3 звички")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ще 1" })).toBeInTheDocument();
  });

  it("без хвоста перемикача немає", () => {
    renderPile([1, 2].map((n) => item({ id: `i${n}`, priority: 100 - n })));
    expect(screen.queryByRole("button", { name: /^Ще / })).toBeNull();
  });

  it("верхній рядок з імперативною дією: джерело today_focus_cta і подія CTA", () => {
    renderPile([
      item({
        id: "nutrition_protein_low",
        action: {
          kind: "module_action",
          module: "nutrition",
          action: "add_meal",
        },
      }),
    ]);
    fireEvent.click(
      screen.getByRole("button", {
        name: /^(?!Сховати).*: title nutrition_protein_low/,
      }),
    );
    expect(mocks.openHubModuleWithAction).toHaveBeenCalledWith(
      "nutrition",
      "add_meal",
      "today_focus_cta",
    );
    expect(mocks.trackEvent).toHaveBeenCalledWith(
      "today_focus_cta_clicked",
      expect.objectContaining({
        rec_id: "nutrition_protein_low",
        has_pwa_action: true,
      }),
    );
  });

  it("нижчий рядок: «Відкрити» іде через onOpenTarget з hash, без події CTA", () => {
    const onOpenTarget = renderPile([
      item({ id: "top", priority: 99 }),
      item({
        id: "x",
        module: "finyk",
        action: {
          kind: "open_module",
          module: "finyk",
          hash: "budgets?cat=smoking",
        },
      }),
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Відкрити Фінік: title x" }),
    );
    expect(onOpenTarget).toHaveBeenCalledWith("finyk", "budgets?cat=smoking");
    expect(mocks.trackEvent).not.toHaveBeenCalled();
  });

  it("рядок-інсайт із навігацією іде маршрутом, а не через модуль", () => {
    renderPile([
      item({
        id: "fizruk-pr-pending",
        module: "fizruk",
        action: { kind: "navigate", path: "/fizruk/workouts" },
      }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Відкрити: / }));
    expect(mocks.navigate).toHaveBeenCalledWith("/fizruk/workouts");
  });

  // f3 (рішення власника 2026-10-01): «Відкрити» з тижневої картки веде в
  // «Звіт тижня» на хабі, а не в огляд Фініка за місяць.
  it("тижнева картка: кнопка називає призначення й шле подію хабу", () => {
    const onOpenTarget = renderPile([
      item({
        id: "spending_velocity_high",
        module: "finyk",
        action: { kind: "open_week_report" },
      }),
    ]);
    const button = screen.getByRole("button", { name: /Відкрити звіт тижня/ });
    expect(button.className).toContain("min-h-[44px]");
    fireEvent.click(button);
    expect(mocks.emitHubBus).toHaveBeenCalledWith("openWeekReport", undefined);
    expect(onOpenTarget).not.toHaveBeenCalled();
  });
});

describe("ChecklistNowRows", () => {
  it.each(["відразу", "виконано", "із затримкою", "фокус уже змінився"])(
    "повернення до кроку — %s",
    (state) => {
      const tree = (completed: boolean) => (
        <MemoryRouter
          initialEntries={[{ pathname: "/", key: "from-checklist" }]}
        >
          <NowPile
            now={{
              items: [],
              check: mocks.check,
              checked: [],
              uncheck: vi.fn(),
              habitsClosed: false,
            }}
            onOpenTarget={vi.fn()}
            checklist={
              completed
                ? undefined
                : {
                    moduleId: "finyk",
                    steps: [
                      {
                        id: "view_analytics",
                        label: "Переглянути аналітику",
                        action: "view_analytics",
                        done: false,
                        provenByData: false,
                      },
                    ],
                  }
            }
          />
        </MemoryRouter>
      );
      const home = render(tree(false));
      fireEvent.click(screen.getByText("Перші кроки у Фініку · 1"));
      const row = screen.getByRole("button", { name: "Переглянути аналітику" });
      expect(row).toHaveAttribute("type", "button");
      expect(row.querySelector("svg")).toBeTruthy();
      fireEvent.click(row);
      expect(mocks.navigate).toHaveBeenCalledWith("/finyk/analytics");
      home.unmount();
      const back = render(tree(state !== "відразу"));
      if (state === "із затримкою" || state === "фокус уже змінився") {
        expect(screen.getByRole("heading", { name: "Зараз" })).toHaveFocus();
        if (state === "фокус уже змінився") {
          const next = document.createElement("button");
          document.body.append(next);
          next.focus();
          try {
            back.rerender(tree(false));
            expect(next).toHaveFocus();
          } finally {
            next.remove();
          }
          return;
        }
        back.rerender(tree(false));
      }
      if (state === "виконано") {
        expect(screen.getByRole("heading", { name: "Зараз" })).toHaveFocus();
        expect(screen.queryByText("Перші кроки у Фініку · 1")).toBeNull();
      } else {
        expect(
          screen.getByText("Перші кроки у Фініку · 1").closest("details"),
        ).toHaveAttribute("open");
        expect(
          screen.getByRole("button", { name: "Переглянути аналітику" }),
        ).toHaveFocus();
      }
    },
  );

  it.each([
    ["fizruk", "set_program", "/fizruk/programs"],
    ["fizruk", "check_progress", "/fizruk/progress"],
    ["nutrition", "daily_plan", "/nutrition/menu"],
    ["nutrition", "photo_analysis", "add_meal_photo"],
    ["finyk", "set_budget", "/finyk/budgets"],
  ] as const)(
    "перехід %s → %s має конкретну ціль",
    (moduleId, action, target) => {
      render(
        <MemoryRouter>
          <ul>
            <ChecklistNowRows
              moduleId={moduleId}
              steps={[
                {
                  id: action,
                  label: "Крок",
                  action,
                  done: false,
                  provenByData: false,
                },
              ]}
            />
          </ul>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Крок" }));
      if (target.startsWith("/"))
        expect(mocks.navigate).toHaveBeenCalledWith(target);
      else
        expect(mocks.openHubModuleWithAction).toHaveBeenCalledWith(
          moduleId,
          target,
        );
    },
  );

  it("рядок кроку без декоративного чекбокса (v3.2, позиція 16)", () => {
    render(
      <MemoryRouter>
        <NowPile
          now={{
            items: [],
            check: mocks.check,
            checked: [],
            uncheck: vi.fn(),
            habitsClosed: false,
          }}
          onOpenTarget={vi.fn()}
          checklist={{
            moduleId: "finyk",
            steps: [
              {
                id: "view_analytics",
                label: "Переглянути аналітику",
                done: false,
                provenByData: false,
              },
            ],
          }}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText("Перші кроки у Фініку · 1"));
    const row = screen.getByTestId("checklist-now-row");
    expect(within(row).queryByRole("button")).toBeNull();
    expect(row.querySelector("svg")).toBeNull();
    expect(within(row).getByText("Переглянути аналітику")).toBeTruthy();
    expect(row.querySelector('[class*="border-2"]')).toBeNull();
    expect(within(row).queryByRole("checkbox")).toBeNull();
  });
});

describe("рядки звичок (Р-2 (а), П-16 (А))", () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) m.mockClear();
  });

  it("фокус лишається на лічильнику, а на заголовок іде, коли рядок зник", () => {
    const habit = item({
      id: "routine_habit_now_h1",
      title: "Вода",
      module: "routine",
      checkbox: { kind: "habit", habitId: "h1" },
    });
    const pile = (items: NowItem[]) => (
      <MemoryRouter>
        <NowPile
          now={{
            items,
            check: mocks.check,
            checked: [],
            uncheck: vi.fn(),
            habitsClosed: false,
          }}
          onOpenTarget={vi.fn()}
          onCheckHabit={vi.fn()}
        />
      </MemoryRouter>
    );
    const { rerender } = render(pile([habit]));
    const box = screen.getByRole("checkbox");
    box.focus();
    fireEvent.click(box);
    rerender(pile([{ ...habit, title: "Вода 2" }]));
    expect(box).toHaveFocus();
    rerender(pile([]));
    expect(screen.getByRole("heading", { name: "Зараз" })).toHaveFocus();
  });

  it("квадрат звички відмічає її; порада поруч квадрата не має", () => {
    const onCheckHabit = vi.fn();
    renderPile(
      [
        item({
          id: "routine_habit_now_h1",
          title: "Вода",
          module: "routine",
          action: { kind: "open_module", module: "routine" },
          checkbox: { kind: "habit", habitId: "h1" },
        }),
        item({ id: "a" }),
      ],
      vi.fn(),
      onCheckHabit,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Відмітити звичку: Вода" }),
    );
    expect(onCheckHabit).toHaveBeenCalledWith("h1");
    expect(mocks.check).not.toHaveBeenCalled();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("рядок «ще N звичок» без чекбокса, веде в Рутину; лічильник рахує N", () => {
    const onOpenTarget = vi.fn();
    renderPile(
      [
        item({
          id: "routine_habits_now_more",
          title: "Ще 3 звички на сьогодні",
          module: "routine",
          action: { kind: "open_module", module: "routine" },
          checkbox: { kind: "none" },
          represents: 3,
        }),
      ],
      onOpenTarget,
    );
    const row = screen.getByTestId("now-row");
    expect(within(row).queryByRole("checkbox")).toBeNull();
    fireEvent.click(
      within(row).getByRole("button", {
        name: "Відкрити Рутину: Ще 3 звички на сьогодні",
      }),
    );
    expect(onOpenTarget).toHaveBeenCalledWith("routine", undefined);
    expect(screen.getByText("3 звички")).toBeInTheDocument();
  });
});

describe("рядок «Що нового»", () => {
  const news = { title: "Сержант править записи", onOpen: vi.fn() };
  const renderNews = (items: NowItem[]) =>
    render(
      <MemoryRouter>
        <NowPile
          now={{
            items,
            check: mocks.check,
            checked: [],
            uncheck: vi.fn(),
            habitsClosed: false,
          }}
          onOpenTarget={vi.fn()}
          news={news}
        />
      </MemoryRouter>,
    );

  it("стоїть останнім, навіть коли решта порад згорнута", () => {
    renderNews(["a", "b", "c"].map((id) => item({ id })));
    const rows = within(
      screen.getByRole("region", { name: "Варто знати" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[2]).toHaveTextContent("Що новогоСержант править записи");
    fireEvent.click(screen.getByRole("button", { name: /Що нового/ }));
    expect(news.onOpen).toHaveBeenCalledTimes(1);
  });

  it("показує секцію й тоді, коли порад немає", () => {
    renderNews([]);
    expect(screen.getByTestId("whats-new-row")).toBeInTheDocument();
  });
});
