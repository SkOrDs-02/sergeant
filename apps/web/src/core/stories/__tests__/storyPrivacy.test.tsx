/** @vitest-environment jsdom */
// Статус — Active.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderSlide } from "../components/slides";
import type { NutritionSlideData, FinykSlideData } from "../types";
vi.mock("@finyk/lib/balanceVisibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@finyk/lib/balanceVisibility")>()),
  useBalanceHidden: () => true,
  isFinykBalanceHidden: () => true,
}));
afterEach(cleanup);
it("does not expose amounts, proportions or the saved finance commentary when hidden", () => {
  const slide: FinykSlideData = {
    id: "finyk",
    kind: "finyk",
    label: "Фінанси",
    bg: "",
    agg: {
      txCount: 3,
      totalSpent: 765,
      totalIncome: 733,
      topCategories: [{ name: "Оренда", amount: 661 }],
      monthlyBudget: null,
    },
    ai: { summary: "Витрачено 765 гривень.", comment: "Залишилось 123." },
  };
  const { container } = render(<>{renderSlide(slide)}</>);
  expect(container).toHaveTextContent("••••");
  expect(container).not.toHaveTextContent(
    /765|733|Оренда|661|123|Чистий потік/,
  );
  expect(container.querySelector(".digest-track")).toBeNull();
});
it.each([
  [true, "0 ккал"],
  [false, "Калорійність невідома"],
] as const)(
  "reports explicitly entered zero (%s) without a fictitious average",
  (explicitZero, text) => {
    const slide: NutritionSlideData = {
      id: "nutrition",
      kind: "nutrition",
      label: "Їжа",
      bg: "",
      agg: {
        daysWithMeals: 1,
        daysLogged: 0,
        daysInPeriod: 7,
        avgKcal: 0,
        avgCarbs: 0,
        avgProtein: 0,
        avgFat: 0,
        targetKcal: 0,
        completeDays: 0,
        incompleteDays: 1,
        avgKcalCompleteDays: null,
        explicitZero,
      },
    };
    const { container } = render(<>{renderSlide(slide)}</>);
    expect(container).toHaveTextContent(text);
    expect(container).not.toHaveTextContent(/Середнє|Білки|ціль|%/);
    if (!explicitZero) expect(container).not.toHaveTextContent("0 ккал");
  },
);

it("hides monetary advice including abbreviated units and amounts in words", () => {
  const { container } = render(
    <>
      {renderSlide({
        id: "overall",
        kind: "overall",
        label: "Підсумок",
        bg: "",
        recommendations: [
          "Сума 1 280 гривень",
          "Кава 1,2 тис. ₴",
          "Тисяча гривень",
          "Додай воду",
          "UAH5000",
          "5001USD",
          "є 5002eur",
          "Tuesday",
        ],
      })}
    </>,
  );
  expect(container).not.toHaveTextContent(/280|1,2|гривень|500[012]/);
  expect(container).toHaveTextContent("Додай воду");
  expect(container).toHaveTextContent("Tuesday");
});

it("shows just the empty state when a hidden finance note has no text", () => {
  const { container } = render(
    <>
      {renderSlide({
        id: "finyk",
        kind: "finyk",
        label: "Фінанси",
        bg: "",
        ai: { summary: "", comment: "" },
        agg: null,
      })}
    </>,
  );
  expect(container.querySelectorAll(".digest-facts p")).toHaveLength(1);
});
