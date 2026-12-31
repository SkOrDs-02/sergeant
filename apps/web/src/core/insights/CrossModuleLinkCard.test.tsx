/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CrossModuleLinkCard } from "./CrossModuleLinkCard";
import * as analytics from "../observability/analytics";
import {
  __resetAnalyticsConsentForTests,
  setAnalyticsConsent,
} from "../observability/analyticsConsent";
import { MIN_N, REPEATING_R, STABLE_N } from "./crossModuleLinkTiers";
import { REQUIRED_CONSECUTIVE_CHECKS } from "./crossModuleLinkHistory";

// Ці тести міряють драбину СИЛИ, а не повторюваність: серія перевірок
// передається всюди явно, щоб вони лишились про те, для чого написані.
// Саму повторюваність як умову ступеня перевіряє
// `crossModuleLinkHistory.test.ts`.
const REPEATED = REQUIRED_CONSECUTIVE_CHECKS;

const poleA = {
  module: "fizruk" as const,
  label: "Фізрук",
  value: "3+",
  unit: "тренування / тиждень",
};
const poleB = {
  module: "finyk" as const,
  label: "Фінік",
  value: "−18%",
  unit: "витрат на доставку",
};

describe("CrossModuleLinkCard — напрямок звʼязку", () => {
  afterEach(cleanup);

  // `phrase` — єдине місце в картці, де видно НАПРЯМОК: ступінь
  // несе впевненість, а знак `strength` сам по собі невидимий. Без цих
  // тестів r=+0.74 і r=−0.74 знову могли б виглядати однаково.
  it("показує формулювання над словом ступеня", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={-0.74}
        checks={REPEATED}
        phrase="Коли звичок виконано більше, витрачено менше"
      />,
    );

    const phrase = screen.getByText(
      "Коли звичок виконано більше, витрачено менше",
    );
    const tier = screen.getByText("Тримається стабільно, не причина");
    expect(phrase).toBeInTheDocument();
    // Порядок у DOM: спершу що саме збігається, потім наскільки впевнено.
    expect(
      phrase.compareDocumentPosition(tier) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("без формулювання мовчить про напрямок, а не вигадує його", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={-0.74}
        checks={REPEATED}
      />,
    );

    expect(
      screen.getByText("Тримається стабільно, не причина"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/витрачаєш/)).toBeNull();
  });
});

describe("CrossModuleLinkCard — перевірка доказів", () => {
  // formatDayLabel читає "сьогодні" з реального годинника (deviceDayKey), щоб
  // рік прибирався для дат того самого року — фіксуємо системний час, інакше
  // тест зламався б 1 січня, коли реальний рік розійдеться з 2026-08-xx.
  // `toFake: ["Date"]` лишає setTimeout/setInterval реальними, інакше
  // `userEvent.click` під фейковими таймерами підвисає.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    __resetAnalyticsConsentForTests();
    vi.restoreAllMocks();
  });

  const days = [
    { key: "2026-08-03", valueA: "1,5", valueB: "380" },
    { key: "2026-08-02", valueA: "1,0", valueB: "520" },
  ];

  it.each([true, false])(
    "оцінка %s після перегляду днів не містить самих даних",
    async (helpful) => {
      const user = userEvent.setup();
      const track = vi
        .spyOn(analytics, "trackEvent")
        .mockImplementation(() => {});
      setAnalyticsConsent(true);
      render(
        <CrossModuleLinkCard
          poleA={poleA}
          poleB={poleB}
          observations={STABLE_N}
          strength={0.62}
          checks={REPEATED}
          days={days}
        />,
      );
      expect(screen.queryByText("Це порівняння допомогло?")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Показати ці дні" }));
      await user.click(
        screen.getByRole("button", {
          name: helpful ? "Так, допомогло" : "Ні, не допомогло",
        }),
      );
      expect(screen.getByText("Дякую за оцінку.")).toHaveFocus();
      expect(track).toHaveBeenCalledExactlyOnceWith("cross_module_link_rated", {
        helpful,
      });
      await user.click(screen.getByRole("button", { name: "Сховати" }));
      await user.click(screen.getByRole("button", { name: "Показати ці дні" }));
      expect(screen.getByText("Дякую за оцінку.")).toBeInTheDocument();
      expect(screen.queryByText("Це порівняння допомогло?")).toBeNull();
    },
  );

  it("дні сховані, поки не попросили, і показуються після тапу", async () => {
    const user = userEvent.setup();
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={0.62}
        checks={REPEATED}
        days={days}
      />,
    );

    expect(screen.queryByText("3 серп")).toBeNull();

    const toggle = screen.getByRole("button", { name: "Показати ці дні" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.queryByText("Це порівняння допомогло?")).toBeNull();

    expect(screen.getByText("3 серп")).toBeInTheDocument();
    expect(screen.getByText("2 серп")).toBeInTheDocument();
    expect(screen.getByText("380")).toBeInTheDocument();
    // Підпис пояснює, чому днів саме стільки, а не 60.
    expect(screen.getByText("Дні порівняння")).toBeInTheDocument();
  });

  it("довантажує всі дні й відкриває обидва журнали за датою", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 40 }, (_, i) => ({
      key:
        i < 31
          ? `2026-07-${String(31 - i).padStart(2, "0")}`
          : `2026-06-${61 - i}`,
      valueA: String(i),
      valueB: String(i * 2),
    }));
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={0.62}
        checks={REPEATED}
        days={many}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Показати ці дні" }));

    const rows = screen.getAllByRole("row");
    // 14 днів + рядок заголовка таблиці.
    expect(rows).toHaveLength(15);
    expect(
      screen.getByText(/Показано останні 14 днів із 40/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Показати ще/ }));
    expect(screen.getAllByRole("row")).toHaveLength(29);
    await user.click(screen.getByRole("button", { name: /Показати ще/ }));
    expect(screen.getAllByRole("row")).toHaveLength(41);
    expect(screen.queryByRole("button", { name: /Показати ще/ })).toBeNull();
    await user.click(
      screen.getAllByRole("rowheader").at(-1)!.querySelector("button")!,
    );
    expect(screen.getByRole("link", { name: /Фізрук/ })).toHaveAttribute(
      "href",
      "/fizruk/history?date=2026-06-22",
    );
    expect(screen.getByRole("link", { name: /Фінік/ })).toHaveAttribute(
      "href",
      "/finyk/transactions?date=2026-06-22",
    );
  });

  it("без днів кнопки немає — нема чого розгортати", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={0.62}
        checks={REPEATED}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /Показати ці дні/ }),
    ).toBeNull();
  });
});

describe("CrossModuleLinkCard — три ступені градації", () => {
  afterEach(cleanup);

  it("tier 1 — «поки що збіг» щойно за порогом мовчання", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={MIN_N}
        strength={0.4}
        checks={REPEATED}
        weeks={2}
      />,
    );

    expect(screen.getByText("Поки що збіг, не причина")).toBeInTheDocument();
    expect(screen.getByText("2 тижні · 10 спостережень")).toBeInTheDocument();
    // Без поділу днів на групи чисел немає: одне середнє нічого не порівнює.
    expect(screen.queryByText(/У середньому/)).toBeNull();
  });

  it("tier 2 — «повторюється», коли сила перетнула REPEATING_R", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={10}
        strength={REPEATING_R}
        checks={REPEATED}
      />,
    );

    expect(screen.getByText("Повторюється, не причина")).toBeInTheDocument();
    // Без переданого `weeks` метадані обмежуються спостереженнями — право
    // мовчати діє і на похідні цифри, не лише на show/hide.
    expect(screen.getByText("10 днів із 60")).toBeInTheDocument();
  });

  it("tier 3 — «тримається стабільно» лише коли сильно І довго", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N}
        strength={0.82}
        checks={REPEATED}
        weeks={9}
      />,
    );

    expect(
      screen.getByText("Тримається стабільно, не причина"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("9 тижнів поспіль · 30 спостережень"),
    ).toBeInTheDocument();
  });

  /**
   * Регресія на схлопнуту драбину (AI-DANGER у `crossModuleLinkTiers.ts`):
   * після фіксу структурних нулів `n` майже завжди більше за `STABLE_N`, тож
   * якби днів вистачало САМИХ ПО СОБІ, кожна помічена пара одразу казала б
   * «Тримається стабільно» — і слово перестало б щось означати.
   */
  it("багато днів на слабкій кореляції лишаються «поки що збігом»", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={59}
        strength={0.42}
        checks={REPEATED}
      />,
    );

    expect(screen.getByText("Поки що збіг, не причина")).toBeInTheDocument();
    expect(screen.queryByText("Тримається стабільно, не причина")).toBeNull();
  });

  it("сильна кореляція на малій вибірці не дотягує до стабільного ступеня", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={STABLE_N - 1}
        strength={-0.9}
        checks={REPEATED}
      />,
    );

    expect(screen.getByText("Повторюється, не причина")).toBeInTheDocument();
    expect(screen.queryByText("Тримається стабільно, не причина")).toBeNull();
  });
});

describe("CrossModuleLinkCard — право мовчати (порожній стан)", () => {
  afterEach(cleanup);

  it("рендерить гідний порожній стан, а не порожній список, коли n < MIN_N", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={2}
        strength={0.9}
        checks={REPEATED}
      />,
    );

    expect(screen.getByText("Поки що звʼязків не бачу")).toBeInTheDocument();
    expect(screen.getByText(/2 з 10 спостережень/)).toBeInTheDocument();
    // Полюси лишаються — контекст «що саме перевіряємо» не зникає, лише
    // конкретні значення/одиниці мовчать.
    expect(screen.getByText("Фізрук")).toBeInTheDocument();
    expect(screen.getByText("Фінік")).toBeInTheDocument();
    // Але сама тіла картки не стверджує ступінь впевненості.
    expect(screen.queryByText("Поки що збіг, не причина")).toBeNull();
    expect(screen.queryByText("Повторюється, не причина")).toBeNull();
    expect(screen.queryByText("Тримається стабільно, не причина")).toBeNull();
  });

  it("залишається мовчазним, коли спостережень достатньо, але звʼязку не видно (|r| < NOTABLE_R)", () => {
    render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={40}
        strength={0.1}
        checks={REPEATED}
      />,
    );

    expect(screen.getByText("Поки що звʼязків не бачу")).toBeInTheDocument();
    // Спостережень досить, тож картка не каже «даних замало» і не тримає
    // смугу прогресу: проблема у відсутності самого звʼязку.
    expect(
      screen.getByText("Порівняв 40 спостережень, помітного збігу немає."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Даних ще замало.")).toBeNull();
    expect(screen.queryByText(/10 з 10/)).toBeNull();
  });

  it("не показує доказову смугу чи місток у порожньому стані", () => {
    const { container } = render(
      <CrossModuleLinkCard
        poleA={poleA}
        poleB={poleB}
        observations={1}
        strength={0}
        checks={REPEATED}
      />,
    );

    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector('[role="img"]')).toBeNull();
  });
});
