// @vitest-environment jsdom
/**
 * Валютні рахунки й банки Monobank у капіталі за курсом НБУ (рішення
 * власника 2026-12-16): рядок показує той самий гривневий еквівалент, що
 * йде в підсумок, а рахунок без курсу названий як такий, що не входить.
 */
import { describe, expect, it, vi } from "vitest";
import { render, renderHook } from "@testing-library/react";

import { AssetsMonoCards } from "./AssetsMonoCards";
import { AssetsMonoJars } from "./AssetsMonoJars";
import { useAssetsState, type AssetsProps } from "./useAssetsState";

const USD = 840;
const NO_RATE = "Без курсу НБУ: не входить у капітал";

const text = () => (document.body.textContent ?? "").replace(/\s/g, " ");

const accounts = [
  { id: "uah", balance: 123_400, currencyCode: 980, type: "black" },
  // 5 000 $ × 41.5 = 207 500 ₴
  { id: "usd", balance: 500_000, currencyCode: USD, type: "black" },
];
const jars = [
  { id: "jar-uah", title: "На відпустку", balance: 250_000, currencyCode: 980 },
  // 1 000 $ × 41.5 = 41 500 ₴
  { id: "jar-usd", title: "Подушка", balance: 100_000, currencyCode: USD },
];

describe("картки Monobank у валюті", () => {
  it("з курсом показує гривневий еквівалент лише біля валютної картки", () => {
    render(
      <AssetsMonoCards
        accounts={accounts}
        hiddenAccounts={[]}
        toggleHideAccount={vi.fn()}
        showBalance
        fxRates={{ [USD]: 41.5 }}
      />,
    );
    expect(text()).toContain("≈ 207 500,00 ₴ за курсом НБУ");
    expect(text().match(/за курсом НБУ/g)).toHaveLength(1);
    expect(text()).not.toContain(NO_RATE);
  });

  it("без курсу каже, що картка не входить у капітал", () => {
    render(
      <AssetsMonoCards
        accounts={accounts}
        hiddenAccounts={[]}
        toggleHideAccount={vi.fn()}
        showBalance
      />,
    );
    expect(text()).toContain(NO_RATE);
    expect(text()).not.toContain("за курсом НБУ");
  });

  it("вимкнена валютна картка не обіцяє суми в капіталі", () => {
    render(
      <AssetsMonoCards
        accounts={accounts}
        hiddenAccounts={["usd"]}
        toggleHideAccount={vi.fn()}
        showBalance
        fxRates={{ [USD]: 41.5 }}
      />,
    );
    expect(text()).not.toContain("за курсом НБУ");
    expect(text()).not.toContain(NO_RATE);
  });
});

describe("банки Monobank у валюті", () => {
  it("з курсом показує гривневий еквівалент валютної банки", () => {
    render(
      <AssetsMonoJars jars={jars} showBalance fxRates={{ [USD]: 41.5 }} />,
    );
    expect(text()).toContain("≈ 41 500,00 ₴ за курсом НБУ");
    expect(text().match(/за курсом НБУ/g)).toHaveLength(1);
  });

  it("без курсу каже, що банка не входить у капітал", () => {
    render(<AssetsMonoJars jars={jars} showBalance />);
    expect(text()).toContain(NO_RATE);
  });
});

describe("підсумок капіталу в Активах", () => {
  const storage = {
    hiddenAccounts: [],
    manualAssets: [],
    setManualAssets: vi.fn(),
    manualDebts: [],
    setManualDebts: vi.fn(),
    receivables: [],
    setReceivables: vi.fn(),
    subscriptions: [],
    setSubscriptions: vi.fn(),
    updateSubscription: vi.fn(),
    addSubscriptionFromRecurring: vi.fn(),
    dismissedRecurring: [],
    dismissRecurring: vi.fn(),
    excludedTxIds: new Set<string>(),
    monoDebtLinkedTxIds: {},
    toggleMonoDebtTx: vi.fn(),
    customCategories: [],
    manualExpenses: [],
  } as unknown as AssetsProps["storage"];

  const state = (mono: Record<string, unknown>) =>
    renderHook(() =>
      useAssetsState({
        mono: { transactions: [], ...mono } as unknown as AssetsProps["mono"],
        storage,
      }),
    ).result.current;

  const fxRate = { uahPerUnit: 41.5, date: "2026-12-21" };
  const [uahAccount, usdAccount] = accounts;
  const [uahJar, usdJar] = jars;

  it("рахує валютну картку й банку за курсом НБУ із запису і сходиться з рядками", () => {
    const s = state({
      accounts: [uahAccount],
      foreignAccounts: [{ ...usdAccount, fxRate }],
      jars: [uahJar, { ...usdJar, fxRate }],
    });
    // картки: 1 234 + 207 500; банки: 2 500 + 41 500
    expect(s.monoTotal).toBe(208_734);
    expect(s.jarsTotal).toBe(44_000);
    expect(s.networth).toBe(252_734);
    expect(s.fxRates).toEqual({ [USD]: 41.5 });
    // Валютна картка стоїть у списку карток поруч із гривневою.
    expect(s.accounts.map((a) => a.id)).toEqual(["uah", "usd"]);
  });

  it("без курсу в записі валютні рахунок і банка лишаються поза сумою", () => {
    const s = state({
      accounts: [uahAccount],
      foreignAccounts: [usdAccount],
      jars,
    });
    expect(s.monoTotal).toBe(1_234);
    expect(s.jarsTotal).toBe(2_500);
    expect(s.networth).toBe(3_734);
    expect(s.accounts.map((a) => a.id)).toEqual(["uah", "usd"]);
  });

  it("вимкнена валютна картка не входить у суму", () => {
    const s = state({
      accounts: [uahAccount],
      foreignAccounts: [{ ...usdAccount, fxRate }],
      jars: [],
    });
    expect(s.monoTotal).toBe(208_734);
    const hidden = renderHook(() =>
      useAssetsState({
        mono: {
          transactions: [],
          accounts: [uahAccount],
          foreignAccounts: [{ ...usdAccount, fxRate }],
          jars: [],
        } as unknown as AssetsProps["mono"],
        storage: { ...storage, hiddenAccounts: ["usd"] },
      }),
    ).result.current;
    expect(hidden.monoTotal).toBe(1_234);
  });
});
