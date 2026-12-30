// @vitest-environment jsdom
/**
 * Last validated: 2026-08-17
 * Status: Active
 *
 * Пін на регресію, яку знайшов тестер 2026-08-17: шкала без опори і
 * порожній день, що виглядає як «мало зʼїв».
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WeekKcalCard } from "./WeekKcalCard";
import type { Meal, MacrosRow } from "@sergeant/nutrition-domain";

function row(date: string, kcal: number): MacrosRow {
  return { date, kcal, protein_g: 0, fat_g: 0, carbs_g: 0 };
}

// 2026-08-10 — понеділок.
const WEEK: MacrosRow[] = [
  row("2026-08-10", 0),
  row("2026-08-11", 1200),
  row("2026-08-12", 1800),
  row("2026-08-13", 0),
  row("2026-08-14", 0),
  row("2026-08-15", 0),
  row("2026-08-16", 0),
];

/** Ціль, незмінна весь тиждень — той самий випадок, що був до ряду цілей. */
function flat(goal: number, rows: readonly unknown[]): (number | null)[] {
  return rows.map(() => (goal > 0 ? goal : null));
}

const TODAY = "2026-08-12";

function meal(kcal: number | null): Meal {
  return {
    id: String(kcal),
    name: "Каша",
    time: "08:00",
    mealType: "breakfast",
    label: "Сніданок",
    macros: { kcal, protein_g: null, fat_g: null, carbs_g: null },
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}
describe("WeekKcalCard", () => {
  it("майбутня страва без калорійності не змінює підсумок", () => {
    render(
      <WeekKcalCard
        rows={WEEK.map((r) => row(r.date, 0))}
        goalsByDay={flat(0, WEEK)}
        todayIso={TODAY}
        log={{ "2026-08-13": { meals: [meal(null)] } }}
      />,
    );
    expect(screen.getByText("Ще немає записів цього тижня")).toBeTruthy();
  });
  it.each([
    [null, "Калорійність невідома"],
    [0, "0 ккал · поза середнім"],
  ] as const)(
    "запис із %s ккал є в журналі тижня й на стовпчику",
    (kcal, label) => {
      const log = { [TODAY]: { meals: [meal(kcal)] } };
      const { rerender } = render(
        <WeekKcalCard
          rows={WEEK.map((r) => row(r.date, 0))}
          goalsByDay={flat(0, WEEK)}
          todayIso={TODAY}
          log={log}
        />,
      );
      expect(screen.getByText(label)).toBeTruthy();
      rerender(
        <WeekKcalCard
          rows={WEEK}
          goalsByDay={flat(0, WEEK)}
          todayIso="2026-08-14"
          log={{ "2026-08-13": log[TODAY] }}
        />,
      );
      const bar = screen
        .getByTestId("week-kcal-empty-2026-08-13")
        .closest("button")!;
      expect(bar.getAttribute("aria-label")).toContain(label);
      fireEvent.click(bar);
      expect(screen.getByText((text) => text.endsWith(label))).toBeTruthy();
    },
  );
  it("пояснює сім дат, відрізняє нуль, невідоме, пропуск і майбутнє", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(0, WEEK)}
        todayIso="2026-08-14"
        log={{
          "2026-08-10": { meals: [meal(0)] },
          "2026-08-11": { meals: [meal(1200)] },
          "2026-08-12": { meals: [meal(1800)] },
          "2026-08-13": { meals: [meal(null)] },
        }}
      />,
    );
    fireEvent.click(screen.getByText(/1\s?500/));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.getByText(/Враховано днів – 2/)).toBeTruthy();
    expect(screen.getByText(/2026-08-10.*0 ккал · поза середнім/)).toBeTruthy();
    expect(screen.getByText(/2026-08-13.*Калорійність невідома/)).toBeTruthy();
    expect(screen.getByText(/2026-08-14.*Без записів/)).toBeTruthy();
    expect(screen.getByText(/2026-08-15.*Майбутній день/)).toBeTruthy();
  });
  it("називає опору шкали ціллю, коли ціль задана", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    expect(screen.getByText(/ціль\s2\s?000/)).toBeTruthy();
  });

  it("називає стелю максимумом, коли цілі немає", () => {
    // Саме цей стан був на скріншоті тестера: цілі немає, шкала
    // самонормалізована — тож стеля мусить бути хоч підписана.
    render(
      <WeekKcalCard rows={WEEK} goalsByDay={flat(0, WEEK)} todayIso={TODAY} />,
    );
    expect(screen.getByText(/макс\s1\s?800/)).toBeTruthy();
    expect(screen.queryByText(/ціль/)).toBeNull();
  });

  it("малює лінію цілі лише коли ціль задана", () => {
    const { container: withGoal } = render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    expect(withGoal.querySelectorAll(".border-dashed").length).toBe(7);

    const { container: noGoal } = render(
      <WeekKcalCard rows={WEEK} goalsByDay={flat(0, WEEK)} todayIso={TODAY} />,
    );
    expect(noGoal.querySelectorAll(".border-dashed").length).toBe(0);
  });

  it("малює порожній день пласким треком, а не стовпчиком", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    expect(screen.getByTestId("week-kcal-empty-2026-08-10")).toBeTruthy();
    expect(screen.queryByTestId("week-kcal-bar-2026-08-10")).toBeNull();
    expect(screen.getByTestId("week-kcal-bar-2026-08-11")).toBeTruthy();
  });

  it("показує агрегат тижня, поки день не вибрано", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    // Завершений день один, сьогодні ще триває: середнє рахувати нема з чого.
    expect(screen.getByText(/^3\s?000 ккал$/)).toBeTruthy();
    expect(screen.queryByText(/сер\./)).toBeNull();
  });

  it("середнє бере лише завершені дні, сьогодні поза ним", () => {
    const rows = WEEK.map((r) =>
      r.date === "2026-08-10" ? row(r.date, 1600) : r,
    );
    render(
      <WeekKcalCard
        rows={rows}
        goalsByDay={flat(2000, rows)}
        todayIso={TODAY}
      />,
    );
    // (1600 + 1200) / 2; сьогоднішні 1800 лише в сумі.
    expect(
      screen.getByText(/4\s?600 ккал · сер\. 1\s?400\/день без сьогодні/),
    ).toBeTruthy();
  });

  // logic-43: запис на завтра (журнал туди пускає навмисно) — план, і
  // тижневе середнє його не рахує, як і «Аналітика (тренди)».
  it("не підмішує майбутній день в агрегат тижня", () => {
    const withFuture = WEEK.map((r) =>
      r.date === "2026-08-14" ? row(r.date, 600) : r,
    );
    render(
      <WeekKcalCard
        rows={withFuture}
        goalsByDay={flat(2000, withFuture)}
        todayIso={TODAY}
      />,
    );
    expect(screen.getByText(/^3\s?000 ккал$/)).toBeTruthy();
  });

  it("показує ккал вибраного дня і знімає вибір повторним тапом", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    const tuesday = screen.getByRole("button", { name: /Вт, 1\s?200 ккал/ });

    fireEvent.click(tuesday);
    expect(screen.getByText(/^Вт · 1\s?200 ккал$/)).toBeTruthy();
    expect(tuesday.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(tuesday);
    expect(screen.queryByText(/^Вт · 1\s?200 ккал$/)).toBeNull();
    expect(tuesday.getAttribute("aria-pressed")).toBe("false");
  });

  it("не вигадує ккал для дня без записів при виборі", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Пн, немає записів" }));
    expect(screen.getByText("Пн · немає записів")).toBeTruthy();
  });

  it("фарбує перебір понад ціль у warning, а не в колір модуля", () => {
    render(
      <WeekKcalCard
        rows={[row("2026-08-10", 3000), row("2026-08-11", 1500)]}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    const bar = screen.getByTestId("week-kcal-bar-2026-08-10");
    expect(bar.className).toContain("bg-danger");
    expect(bar.className).not.toContain("bg-chart-nutrition");
  });

  it("чесно повідомляє порожній тиждень замість порожнього графіка", () => {
    const emptyWeek = WEEK.map((r) => row(r.date, 0));
    render(
      <WeekKcalCard
        rows={emptyWeek}
        goalsByDay={flat(0, emptyWeek)}
        todayIso={TODAY}
      />,
    );
    expect(screen.getByText("Ще немає записів цього тижня")).toBeTruthy();
    // Без даних і без цілі підписувати нічого — «макс 1» було б брехнею.
    expect(screen.queryByText(/макс/)).toBeNull();
  });

  it("залишає сім днів під захистом мінімальної зони дотику", () => {
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
      />,
    );
    const days = screen.getByRole("group").querySelectorAll("button");
    expect(days).toHaveLength(7);
    for (const day of days) expect(day).not.toHaveAttribute("data-compact");
  });

  it("дає кнопці журналу працювати", () => {
    let clicked = 0;
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
        onGoToLog={() => {
          clicked += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Журнал/ }));
    expect(clicked).toBe(1);
  });

  // Regression PR-N5 (аудит 2026-09-13): картка має власний обраний день, а
  // посилання «Журнал» його ігнорувало — людина тапала середу, читала її
  // калорії в підрядку й потрапляла в сьогодні.
  it("відкриває журнал на дні, який обрано в графіку", () => {
    const calls: (string | undefined)[] = [];
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
        onGoToLog={(dateIso) => calls.push(dateIso)}
      />,
    );
    fireEvent.click(screen.getByTestId("week-kcal-bar-2026-08-11"));
    fireEvent.click(screen.getByRole("button", { name: /Журнал/ }));
    expect(calls).toEqual(["2026-08-11"]);
  });

  it("не нав'язує день, коли в графіку нічого не обрано", () => {
    const calls: (string | undefined)[] = [];
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
        onGoToLog={(dateIso) => calls.push(dateIso)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Журнал/ }));
    expect(calls).toEqual([undefined]);
  });

  it("знімає день із наміру разом зі зняттям вибору", () => {
    const calls: (string | undefined)[] = [];
    render(
      <WeekKcalCard
        rows={WEEK}
        goalsByDay={flat(2000, WEEK)}
        todayIso={TODAY}
        onGoToLog={(dateIso) => calls.push(dateIso)}
      />,
    );
    const bar = screen.getByTestId("week-kcal-bar-2026-08-11");
    fireEvent.click(bar);
    fireEvent.click(bar);
    fireEvent.click(screen.getByRole("button", { name: /Журнал/ }));
    expect(calls).toEqual([undefined]);
  });
});
