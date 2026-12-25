import { describe, expect, it } from "vitest";
import { buildBalanceForecast } from "./balanceForecast";

const at = (day: string) => Date.parse(`${day}T12:00:00+02:00`);
const base = {
  manualDebts: [],
  receivables: [],
  transactions: [],
  balanceMinor: 1_840_000,
};
const short = (f: ReturnType<typeof buildBalanceForecast>) =>
  f.entries.map((e) => [
    e.name,
    e.daysLeft,
    e.amountMinor / 100,
    e.balanceAfterMinor / 100,
  ]);

describe("buildBalanceForecast", () => {
  it("рахує залишок після кожного платежу за датами", () => {
    const f = buildBalanceForecast({
      ...base,
      nowMs: at("2026-12-21"),
      subscriptions: [
        { id: "n", name: "Netflix", billingDay: 5, expectedAmount: 27_900 },
        {
          id: "k",
          name: "Комунальні",
          billingDay: 28,
          expectedAmount: 240_000,
        },
      ],
      manualDebts: [
        {
          id: "d",
          name: "Кредит",
          amount: 0,
          totalAmount: 1_000,
          dueDate: "2027-01-10",
        },
      ],
      receivables: [
        { id: "r", name: "Андрій", amount: 2_000, dueDate: "2027-01-10" },
      ],
    });
    expect(short(f)).toEqual([
      ["Комунальні", 7, -2_400, 16_000],
      ["Netflix", 15, -279, 15_721],
      ["Кредит", 20, -1_000, 14_721],
      ["Андрій", 20, 2_000, 16_721],
    ]);
    expect(f.endMinor).toBe(1_672_100);
    expect([
      f.endDate.getFullYear(),
      f.endDate.getMonth(),
      f.endDate.getDate(),
    ]).toEqual([2027, 0, 20]);
  });

  it("платіж, уже зроблений сьогодні, вдруге не віднімає", () => {
    const sub = {
      id: "k",
      name: "Комунальні",
      billingDay: 21,
      keyword: "комунальні",
    };
    const f = buildBalanceForecast({
      ...base,
      nowMs: at("2026-12-21"),
      subscriptions: [sub],
      transactions: [
        {
          id: "t",
          amount: -240_000,
          description: "Комунальні послуги",
          time: at("2026-12-21") / 1000,
          currencyCode: 980,
        },
      ],
    });
    // Наступне 21 січня вже поза вікном у 30 днів.
    expect(f.entries).toEqual([]);
    expect(f.endMinor).toBe(f.startMinor);
  });

  it("у короткому місяці бере обидва списання місячної підписки", () => {
    const f = buildBalanceForecast({
      ...base,
      nowMs: at("2027-02-01"),
      subscriptions: [
        { id: "a", name: "Зал", billingDay: 1, expectedAmount: 100_000 },
        {
          id: "b",
          name: "Домен",
          billingDay: 1,
          billingMonth: 2,
          period: "yearly" as const,
          expectedAmount: 50_000,
        },
      ],
    });
    expect(short(f).map(([n, d]) => [n, d])).toEqual([
      ["Зал", 0],
      ["Домен", 0],
      ["Зал", 28],
    ]);
    expect(new Set(f.entries.map((e) => e.id)).size).toBe(3);
  });

  it("платежі без суми чи курсу називає окремо й не рахує", () => {
    const f = buildBalanceForecast({
      ...base,
      nowMs: at("2026-12-21"),
      subscriptions: [
        { id: "u", name: "Хмара", billingDay: 25 },
        {
          id: "x",
          name: "Spotify",
          billingDay: 26,
          currency: "USD",
          expectedAmount: 999,
        },
      ],
    });
    expect(f.entries).toEqual([]);
    expect(f.skipped.map((s) => [s.name, s.reason])).toEqual([
      ["Хмара", "amount"],
      ["Spotify", "rate"],
    ]);
  });

  it("прострочений борг і повернення поза вікном не входять", () => {
    const f = buildBalanceForecast({
      ...base,
      nowMs: at("2026-12-21"),
      subscriptions: [],
      manualDebts: [
        {
          id: "o",
          name: "Сусід",
          amount: 0,
          totalAmount: 300,
          dueDate: "2026-12-10",
        },
      ],
      receivables: [
        { id: "r", name: "Олег", amount: 500, dueDate: "2027-01-21" },
      ],
    });
    expect(f.entries).toEqual([]);
  });
});
