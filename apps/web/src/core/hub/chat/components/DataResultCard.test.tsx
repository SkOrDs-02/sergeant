/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DataResultCard } from "./DataResultCard";

describe("DataResultCard (talk-to-your-data PR4)", () => {
  it("рендерить headline + breakdown-бари для aggregate_spending", () => {
    const result =
      "Витрати за 2026-05-01 – 2026-05-31: 3540 грн усього (59 операц.). " +
      "Розбивка за категоріями: Кафе: 2340 грн (47); Транспорт: 1200 грн (12)";
    render(
      <DataResultCard
        toolName="aggregate_spending"
        result={result}
        title="Розбивка витрат"
      />,
    );

    const card = screen.getByTestId("chat-data-card-aggregate_spending");
    expect(card).toBeInTheDocument();
    expect(card).toHaveTextContent("Розбивка витрат");
    // headline (prefix before the breakdown list).
    expect(card).toHaveTextContent("3540 грн усього");
    // breakdown rows with their values.
    expect(within(card).getByText("Кафе")).toBeInTheDocument();
    expect(within(card).getByText("Транспорт")).toBeInTheDocument();
    expect(within(card).getByText("2340 грн (47)")).toBeInTheDocument();
    expect(within(card).getByText("1200 грн (12)")).toBeInTheDocument();
  });

  it("рендерить metrics із багаторядкового exercise_progress", () => {
    const result = [
      'Прогрес "жим лежачи" за 90 днів (6 сесій):',
      "Макс. вага: 60 → 75 кг (+15)",
      "Обʼєм: 2400 → 3600 кг×повт (+50%)",
      "Найкраще: 75 кг, обʼєм 3600 кг×повт",
    ].join("\n");
    render(
      <DataResultCard
        toolName="exercise_progress"
        result={result}
        title="Прогрес вправи"
      />,
    );

    const card = screen.getByTestId("chat-data-card-exercise_progress");
    // first line is the headline.
    expect(card).toHaveTextContent('Прогрес "жим лежачи" за 90 днів');
    // subsequent lines become metric label/value pairs.
    expect(within(card).getByText("Макс. вага")).toBeInTheDocument();
    expect(within(card).getByText("60 → 75 кг (+15)")).toBeInTheDocument();
    expect(within(card).getByText("Обʼєм")).toBeInTheDocument();
  });

  it("рендерить compare_periods як headline без breakdown", () => {
    const result =
      "Витрати: A (2026-04-01 – 2026-04-30) = 5000 грн; " +
      "B (2026-03-01 – 2026-03-31) = 4200 грн. Різниця (A − B): +800 грн (+19.0%).";
    render(
      <DataResultCard
        toolName="compare_periods"
        result={result}
        title="Порівняння періодів"
      />,
    );

    const card = screen.getByTestId("chat-data-card-compare_periods");
    expect(card).toHaveTextContent("Різниця (A − B): +800 грн");
    // No `; key: value` breakdown list should be split out for compare.
    expect(within(card).queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("парсить listing-хвіст query_transactions у breakdown-рядки", () => {
    const result =
      "Знайдено 2 операц. на суму 320 грн: " +
      "m_1: 2026-05-01 · 120 грн · кава · Кафе; " +
      "m_2: 2026-05-02 · 200 грн · обід · Кафе";
    render(
      <DataResultCard
        toolName="query_transactions"
        result={result}
        title="Операції за запитом"
      />,
    );

    const card = screen.getByTestId("chat-data-card-query_transactions");
    expect(card).toHaveTextContent("Знайдено 2 операц. на суму 320 грн");
    const items = within(card).getAllByRole("listitem");
    expect(items.length).toBe(2);
    // id потрібен моделі (з нього вона кличе change_category), людині — ні:
    // рядок несе дату, опис і категорію, сума праворуч.
    expect(items[0]).toHaveTextContent("2026-05-01 · кава · Кафе");
    expect(items[0]).toHaveTextContent("120 грн");
    expect(card).not.toHaveTextContent("m_1");
    expect(card).not.toHaveTextContent("m_2");
    expect(card.getAttribute("aria-label")).not.toContain("m_1");
  });

  it("одна знайдена операція (без `; `-списку) теж без id", () => {
    render(
      <DataResultCard
        toolName="query_transactions"
        result="Знайдено 1 операц. на суму 120 грн: m_1: 2026-05-01 · 120 грн · кава · Кафе"
        title="Операції за запитом"
      />,
    );
    const card = screen.getByTestId("chat-data-card-query_transactions");
    expect(card).toHaveTextContent("2026-05-01 · 120 грн · кава · Кафе");
    expect(card).not.toHaveTextContent("m_1");
  });

  it("рядок операції без опису й дати не губить суму", () => {
    const result =
      "Знайдено 2 операц. на суму 320 грн: " +
      "ZuHWzqkKGVo=: без дати · 120 грн · Інше; " +
      "m_2: 2026-05-02 · 200 грн · Кафе";
    render(
      <DataResultCard
        toolName="query_transactions"
        result={result}
        title="Операції за запитом"
      />,
    );
    const items = within(
      screen.getByTestId("chat-data-card-query_transactions"),
    ).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("без дати · Інше");
    expect(items[0]).toHaveTextContent("120 грн");
    expect(items[0]).not.toHaveTextContent("ZuHWzqkKGVo=");
  });

  it("показує warning-межу й факт помилки для failed", () => {
    render(
      <DataResultCard
        toolName="query_habits"
        result="Помилка: немає звичок"
        title="Статистика звичок, не вийшло"
        failed
      />,
    );

    const card = screen.getByTestId("chat-data-card-query_habits");
    expect(card.className).toContain("border-warning/30");
    expect(card).toHaveTextContent("Помилка: немає звичок");
  });

  /**
   * Регресія зі скріна користувача 2026-08-06: рядок «Дні без жодного
   * виконання: 6 серп, 5 серп, …» вилазив за межі картки й за край
   * екрана.
   *
   * Причина — `shrink-0` на `<dd>`. Він доречний для «0/7 (0%)», але
   * `parseMultiline` кладе у значення ВЕСЬ хвіст після першої двокрапки, а це
   * буває список. Нестисливий елемент зберігає повну внутрішню ширину.
   *
   * jsdom не рахує layout, тож переповнення як таке тут не побачити —
   * перевіряємо саме той клас, чия відсутність його спричиняла.
   */
  it("довге значення метрики стає стисливим і переноситься", () => {
    render(
      <DataResultCard
        toolName="query_habits"
        result={[
          'Статистика "Зарядка" за 7 днів:',
          "Виконано: 0/7 (0%)",
          "Дні без жодного виконання: 6 серп, 5 серп, 4 серп, 3 серп, 2 серп",
        ].join("\n")}
        title="Статистика звичок"
      />,
    );

    const card = screen.getByTestId("chat-data-card-query_habits");
    const values = within(card).getAllByRole("definition");

    const short = values.find((el) => el.textContent === "0/7 (0%)");
    expect(short?.className).toContain("shrink-0");

    const long = values.find((el) => el.textContent?.includes("6 серп"));
    expect(long).toBeDefined();
    expect(long?.className).not.toContain("shrink-0");
    expect(long?.className).toContain("min-w-0");
    expect(long?.className).toContain("wrap-break-word");
  });

  it("має доступний aria-label з title + headline", () => {
    render(
      <DataResultCard
        toolName="nutrition_averages"
        result={"Середнє харчування за тиждень:\nКалорії: 2100 ккал/день"}
        title="Середнє харчування"
      />,
    );

    expect(
      screen.getByRole("status", {
        name: /Середнє харчування: Середнє харчування за тиждень/,
      }),
    ).toBeInTheDocument();
  });
});

it("показує копійки в підсумку й розбивці витрат", () => {
  render(
    <DataResultCard
      toolName="aggregate_spending"
      title="Розбивка витрат"
      result="Витрати за 1–22 кві: 5,39 грн усього (11 операц.). Розбивка за категоріями: Продукти: 4,90 грн (10); Транспорт: 0,49 грн (1)"
    />,
  );
  const card = screen.getByTestId("chat-data-card-aggregate_spending");
  expect(card.textContent).toContain("5,39 грн усього");
  expect(card.textContent).toContain("4,90 грн (10)");
  expect(card.textContent).toContain("0,49 грн (1)");
});
