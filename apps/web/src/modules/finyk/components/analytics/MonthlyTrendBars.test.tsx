// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MonthlyTrendBars } from "./MonthlyTrendBars";

const short = [
  { month: "2026-08", spentMinor: 1_234_500, txCount: 4, isCurrent: false },
  { month: "2026-09", spentMinor: 300_000, txCount: 2, isCurrent: true },
];

const points = [
  { month: "2026-07", spentMinor: 900_000, txCount: 3, isCurrent: false },
  ...short,
];

describe("MonthlyTrendBars", () => {
  it("коротка історія: стовпців немає, підпис каже, з якого місяця ведеш", () => {
    render(
      <MonthlyTrendBars
        points={short}
        averageMinor={1_234_500}
        perDayMinor={20_000}
      />,
    );
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(
      screen.getByText(/Ведеш з серпня: динаміка видна від трьох місяців/),
    ).toBeInTheDocument();
    expect(screen.getByText(/У середньому/)).toHaveTextContent(/12\s?345/);
    expect(screen.getByText(/на день/)).toHaveTextContent(/200/);
  });

  it("без завершених місяців середнього за місяць немає", () => {
    render(<MonthlyTrendBars points={points.slice(2)} averageMinor={null} />);
    expect(screen.queryByText(/У середньому/)).toBeNull();
  });

  it("«Приховати суми» ховає суми і в підписах стовпців", () => {
    render(
      <MonthlyTrendBars
        points={points}
        averageMinor={1_234_500}
        showBalance={false}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: /суму приховано/ }),
    ).toHaveLength(3);
    expect(screen.queryByText(/У середньому/)).toBeNull();
  });

  // Раніше стовпці були `aria-hidden` дівами, а точна сума жила лише в
  // sr-only: побачити, скільки витрачено в серпні, можна було тільки за
  // висотою. Тепер стовпець тапається (патерн BarChart із хаб-звіту).
  describe("тап по стовпцю", () => {
    const bars = () => screen.getAllByRole("button", { name: /р\.: / });

    it("кожен стовпець — кнопка з підписом «місяць: сума», нічого не вибрано", () => {
      render(<MonthlyTrendBars points={points} />);
      expect(bars()).toHaveLength(3);
      expect(
        screen.getByRole("button", { name: /серпень 2026 р\.: 12\s?345\s?₴/ }),
      ).toHaveAttribute("aria-pressed", "false");
      expect(
        screen.getByRole("button", {
          name: /вересень 2026 р\.: 3\s?000\s?₴, місяць ще триває/,
        }),
      ).toHaveAttribute("aria-pressed", "false");
    });

    it("тап показує суму місяця над стовпцями й позначає кнопку натиснутою", () => {
      render(<MonthlyTrendBars points={points} />);
      const august = screen.getByRole("button", { name: /серпень 2026/ });

      fireEvent.click(august);

      expect(august).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByText(/^серпень 2026 р\.: 12\s?345\s?₴$/),
      ).toBeInTheDocument();
    });

    it("поточний місяць у рядку вибору лишається позначений як неповний", () => {
      render(<MonthlyTrendBars points={points} />);
      fireEvent.click(screen.getByRole("button", { name: /вересень 2026/ }));
      expect(
        screen.getByText(/^вересень 2026 р\.: 3\s?000\s?₴, місяць ще триває$/),
      ).toBeInTheDocument();
    });

    it("повторний тап знімає вибір, інший стовпець переносить його", () => {
      render(<MonthlyTrendBars points={points} />);
      const [, august, september] = bars();

      fireEvent.click(august!);
      fireEvent.click(september!);
      expect(august).toHaveAttribute("aria-pressed", "false");
      expect(september).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByText(/^серпень 2026 р\.: /)).toBeNull();

      fireEvent.click(september!);
      expect(september).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByText(/^вересень 2026 р\.: /)).toBeNull();
    });

    it("«Приховати суми»: рядок вибору каже «суму приховано», число не світиться", () => {
      const { container } = render(
        <MonthlyTrendBars points={points} showBalance={false} />,
      );
      fireEvent.click(bars()[1]!);

      expect(
        screen.getByText(/^серпень 2026 р\.: суму приховано$/),
      ).toBeInTheDocument();
      expect(container).not.toHaveTextContent(/12\s?345/);
      expect(container.innerHTML).not.toMatch(/12\s?345/);
    });

    it("стовпці лишаються пунктами списку, а вибір не зсуває розкладку: рядок суми має фіксовану висоту", () => {
      const { container } = render(<MonthlyTrendBars points={points} />);
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
      const readout = container.querySelector(".h-4.mb-1");
      expect(readout).not.toBeNull();
      expect(readout).toBeEmptyDOMElement();
      fireEvent.click(bars()[1]!);
      expect(container.querySelector(".h-4.mb-1")).not.toBeEmptyDOMElement();
    });
  });
});
