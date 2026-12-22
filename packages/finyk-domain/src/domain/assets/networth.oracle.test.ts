import { describe, expect, it } from "vitest";

import {
  computeAssetsSummary,
  countExcludedManualAssets,
  sumManualAssetsUAH,
} from "./aggregates.js";
import { getMonoTotals } from "../../lib/accounts.js";
import { computeMonthlySaved } from "./savings.js";
import { toUahMinor, valueAsset } from "./valuation.js";
import type {
  AssetsDebt,
  AssetsReceivable,
  ManualAsset,
  MonoAccount,
  MonoJarLike,
} from "./types.js";

// Оракул: кожне очікуване число нижче пораховане вручну з вхідних даних
// (розрахунок у коментарі поруч), а не функціями домену. Якщо формула
// капіталу зміниться, тест має впасти, а не перерахуватись разом із кодом.

const TODAY = "2026-04-11";
const UAH = 980;
const USD = 840;
const EUR = 978;

const accounts: MonoAccount[] = [
  // 12 345.67 ₴ власних коштів
  { id: "black", balance: 1_234_567, creditLimit: 0, currencyCode: UAH },
  // кредитка: ліміт 50 000, баланс 30 000 → борг 20 000, власних 0
  {
    id: "credit-used",
    balance: 3_000_000,
    creditLimit: 5_000_000,
    currencyCode: UAH,
  },
  // кредитка з власними понад ліміт: 70 000 − 50 000 = 20 000 власних
  {
    id: "credit-own",
    balance: 7_000_000,
    creditLimit: 5_000_000,
    currencyCode: UAH,
  },
  // дебетова в мінусі: борг 15.50
  { id: "overdraft", balance: -1_550, creditLimit: 0, currencyCode: UAH },
  // валютні рахунки входять за курсом НБУ (рішення власника 2026-12-16);
  // без курсу лишаються поза капіталом: ні в активи, ні в пасиви
  { id: "usd-card", balance: 500_000, creditLimit: 0, currencyCode: USD },
  { id: "eur-minus", balance: -10_000, creditLimit: 0, currencyCode: EUR },
  // прихований рахунок не входить нікуди
  { id: "hidden", balance: 9_999_999, creditLimit: 0, currencyCode: UAH },
];

const jars: MonoJarLike[] = [
  { id: "jar-uah", balance: 250_000, currencyCode: UAH }, // 2 500
  { id: "jar-usd", balance: 100_000, currencyCode: USD }, // 1 000 $, за курсом
  { id: "jar-minus", balance: -500, currencyCode: UAH }, // 0
  { id: "jar-null", balance: null, currencyCode: UAH }, // 0
];

const manualAssets: ManualAsset[] = [
  // 1 000.50 ₴
  { id: "cash", name: "Сейф", amount: 1000.5, currency: "UAH" },
  // 100.10 $ × 41.25 = 4 129.125 → 4 129.13 ₴ (одне округлення до копійки)
  {
    id: "usd",
    name: "Долари",
    amount: 100.1,
    currency: "USD",
    fxRate: { uahPerUnit: 41.25, asOf: "2026-04-01" },
  },
  // без курсу: поза капіталом, але у лічильнику виключених
  { id: "eur", name: "Євро", amount: 200, currency: "EUR" },
  // закритий: поза капіталом і поза лічильником
  {
    id: "closed",
    name: "Старий вклад",
    amount: 900,
    currency: "USD",
    status: "closed",
    fxRate: { uahPerUnit: 41.25, asOf: "2026-01-01" },
  },
  // фонд у $: оцінка 1 200 $ на 1 березня + внесок 50 $ після неї = 1 250 $;
  // повернення 1 травня ще не настало. 1 250 $ × 40 = 50 000 ₴
  {
    id: "fund",
    name: "Фонд",
    amount: 0,
    currency: "USD",
    kind: "fund",
    fxRate: { uahPerUnit: 40, asOf: "2026-04-01" },
    events: [
      {
        id: "f1",
        type: "contribution",
        date: "2026-01-10",
        amountMinor: 100_000,
      },
      { id: "f2", type: "valuation", date: "2026-03-01", amountMinor: 120_000 },
      {
        id: "f3",
        type: "contribution",
        date: "2026-03-05",
        amountMinor: 5_000,
      },
      { id: "f4", type: "withdrawal", date: "2026-05-01", amountMinor: 2_500 },
    ],
  },
  // депозит 100 000 ₴ під 14.6 % з 1 січня, податок 23 %, 100 днів до 11 квітня:
  // 100 000 × 0.146 × 100 / 365 × 0.77 = 3 080.00 ₴ → 103 080 ₴
  {
    id: "deposit",
    name: "Депозит",
    amount: 0,
    currency: "UAH",
    kind: "deposit",
    deposit: {
      ratePct: 14.6,
      startDate: "2026-01-01",
      capitalization: "end",
      taxPct: 23,
    },
    events: [
      {
        id: "d1",
        type: "contribution",
        date: "2026-01-01",
        amountMinor: 10_000_000,
      },
    ],
  },
];

const manualDebts: AssetsDebt[] = [
  // 5 000 − 1 200.40 сплачено = 3 799.60
  {
    id: "debt-1",
    amount: 5000,
    totalAmount: 5000,
    linkedTxIds: ["p1"],
    txLinks: { p1: { role: "payment", amount: 1200.4 } },
  },
  // база max(1 000, джерело 1 500) + зростання 250 = 1 750; сплачено 2 000 → 0
  {
    id: "debt-2",
    amount: 1000,
    totalAmount: 1000,
    linkedTxIds: ["s1", "i1", "p2"],
    txLinks: {
      s1: { role: "source", amount: 1500 },
      i1: { role: "increase", amount: 250 },
      p2: { role: "payment", amount: 2000 },
    },
  },
];

const receivables: AssetsReceivable[] = [
  // 800 − 300 повернули = 500
  {
    id: "rec-1",
    amount: 800,
    linkedTxIds: ["r1"],
    txLinks: { r1: { role: "payment", amount: 300 } },
  },
];

const base = {
  accounts,
  hiddenAccounts: ["hidden"],
  manualAssets,
  manualDebts,
  receivables,
  transactions: [],
  jars,
  cashOnHandMinor: 45_050, // 450.50 ₴
  today: TODAY,
};

describe("оракул капіталу: змішаний валютний портфель", () => {
  it("кожен доданок формули збігається з ручним розрахунком", () => {
    const s = computeAssetsSummary(base);

    expect(s.monoBalance).toBeCloseTo(32_345.67, 2); // 12 345.67 + 20 000
    expect(s.monoDebt).toBeCloseTo(20_015.5, 2); // 20 000 + 15.50
    // 1 000.50 + 4 129.13 + 50 000 + 103 080
    expect(s.manualAssetTotal).toBeCloseTo(158_209.63, 2);
    expect(s.jarsTotal).toBeCloseTo(2_500, 2);
    expect(s.receivableTotal).toBeCloseTo(500, 2);
    expect(s.cashOnHandTotal).toBeCloseTo(450.5, 2);
    expect(s.manualDebtTotal).toBeCloseTo(3_799.6, 2);

    // 32 345.67 + 158 209.63 + 500 + 2 500 + 450.50
    expect(s.totalAssets).toBeCloseTo(194_005.8, 2);
    // 20 015.50 + 3 799.60
    expect(s.totalLiabilities).toBeCloseTo(23_815.1, 2);
    expect(s.networth).toBeCloseTo(170_190.7, 2);
  });

  it("лічильник виключених називає лише відкритий актив без курсу", () => {
    expect(countExcludedManualAssets(manualAssets)).toBe(1);
  });

  it("без курсу НБУ валютний рахунок і валютна банка не змінюють жодного числа", () => {
    const withoutForeign = computeAssetsSummary({
      ...base,
      accounts: accounts.filter((a) => a.currencyCode === UAH),
      jars: jars.filter((j) => j.currencyCode === UAH),
    });
    expect(computeAssetsSummary(base)).toEqual(withoutForeign);
  });

  it("курс входить множником: удвічі більший курс дає удвічі більшу суму", () => {
    const at = (uahPerUnit: number) =>
      sumManualAssetsUAH(
        [
          {
            id: "u",
            name: "u",
            amount: 250,
            currency: "USD",
            fxRate: { uahPerUnit, asOf: TODAY },
          },
        ],
        TODAY,
      );
    expect(at(40)).toBe(10_000); // 250 $ × 40
    expect(at(80)).toBe(20_000);
  });

  it("результат активу рахується у валюті активу, гривня лише за курсом", () => {
    const fund = manualAssets.find((a) => a.id === "fund") as ManualAsset;
    const v = valueAsset(fund, TODAY);
    expect(v.valueMinor).toBe(125_000); // 1 250 $
    expect(v.investedMinor).toBe(105_000); // 1 000 $ + 50 $
    expect(v.resultMinor).toBe(20_000); // +200 $
    expect(v.resultPct).toBeCloseTo(19.0476, 3); // 200 / 1 050
    expect(v.uahMinor).toBe(5_000_000); // 50 000 ₴
  });
});

describe("оракул капіталу: валютні рахунки й банки Monobank за курсом НБУ", () => {
  // Курс НБУ: гривень за одиницю, ключ - числовий код валюти рахунку.
  const fxRates = { [USD]: 41.5, [EUR]: 48.2 };

  it("валютний рахунок, мінус на ньому і валютна банка входять за курсом", () => {
    const s = computeAssetsSummary({ ...base, fxRates });

    // 32 345.67 + 5 000 $ × 41.5 (207 500)
    expect(s.monoBalance).toBeCloseTo(239_845.67, 2);
    // 20 015.50 + 100 € × 48.2 (4 820)
    expect(s.monoDebt).toBeCloseTo(24_835.5, 2);
    // 2 500 + 1 000 $ × 41.5 (41 500)
    expect(s.jarsTotal).toBeCloseTo(44_000, 2);
    // ручні активи курсу НБУ не бачать: у них свій, введений вручну
    expect(s.manualAssetTotal).toBeCloseTo(158_209.63, 2);

    // 239 845.67 + 158 209.63 + 500 + 44 000 + 450.50
    expect(s.totalAssets).toBeCloseTo(443_005.8, 2);
    // 24 835.50 + 3 799.60
    expect(s.totalLiabilities).toBeCloseTo(28_635.1, 2);
    expect(s.networth).toBeCloseTo(414_370.7, 2);
  });

  it("валюта без курсу лишається поза сумою, центи копійками не стають", () => {
    const onlyUsd = computeAssetsSummary({ ...base, fxRates: { [USD]: 41.5 } });
    expect(onlyUsd.monoBalance).toBeCloseTo(239_845.67, 2);
    expect(onlyUsd.monoDebt).toBeCloseTo(20_015.5, 2); // мінус у € не увійшов

    for (const bad of [0, -41.5, Number.NaN, Infinity]) {
      const s = computeAssetsSummary({
        ...base,
        fxRates: { [USD]: bad, [EUR]: bad },
      });
      expect(s).toEqual(computeAssetsSummary(base));
    }
  });

  it("прихований валютний рахунок не входить і з курсом", () => {
    const s = computeAssetsSummary({
      ...base,
      hiddenAccounts: ["hidden", "usd-card", "eur-minus"],
      fxRates,
    });
    expect(s.monoBalance).toBeCloseTo(32_345.67, 2);
    expect(s.monoDebt).toBeCloseTo(20_015.5, 2);
  });

  it("половина копійки округлюється вгору, одним округленням на рахунок", () => {
    // 100.10 $ × 41.25 = 412 912.5 коп. → 4 129.13 ₴
    const totals = getMonoTotals(
      [{ id: "u", balance: 10_010, creditLimit: 0, currencyCode: USD }],
      [],
      { [USD]: 41.25 },
    );
    expect(totals.balance).toBe(4_129.13);
  });

  it("валютна кредитка: власні понад ліміт в активи, борг у пасиви, обидва за курсом", () => {
    // ліміт 1 000 $, баланс 400 $ → борг 600 $ × 40 = 24 000 ₴, власних 0
    // ліміт 1 000 $, баланс 1 250 $ → власних 250 $ × 40 = 10 000 ₴, боргу 0
    const totals = getMonoTotals(
      [
        { id: "c1", balance: 40_000, creditLimit: 100_000, currencyCode: USD },
        { id: "c2", balance: 125_000, creditLimit: 100_000, currencyCode: USD },
      ],
      [],
      { [USD]: 40 },
    );
    expect(totals).toEqual({ balance: 10_000, debt: 24_000 });
  });
});

describe("оракул курсу активу", () => {
  const usd = (uahPerUnit: unknown) =>
    ({
      currency: "USD",
      fxRate: { uahPerUnit, asOf: TODAY },
    }) as Pick<ManualAsset, "currency" | "fxRate">;

  it("непридатний курс не дає суми в гривні", () => {
    for (const bad of [0, -41, Number.NaN, Infinity, null, undefined, "41,5"]) {
      expect(toUahMinor(usd(bad), 10_000)).toBeNull();
    }
    expect(toUahMinor({ currency: "USD" }, 10_000)).toBeNull();
    expect(toUahMinor({ currency: "USD", fxRate: null }, 10_000)).toBeNull();
  });

  it("гривневий актив курсу не потребує і не множиться на нього", () => {
    expect(toUahMinor({ currency: "UAH" }, 12_345)).toBe(12_345);
    expect(
      toUahMinor(
        { currency: "UAH", fxRate: { uahPerUnit: 41, asOf: TODAY } },
        12_345,
      ),
    ).toBe(12_345);
  });

  it("половина копійки округлюється вгору, одним округленням", () => {
    // 100.10 $ × 41.25 = 412 912.5 коп.
    expect(toUahMinor(usd(41.25), 10_010)).toBe(412_913);
  });
});

describe("оракул «Відкладено за місяць» у валюті", () => {
  it("внески й повернення валютного активу йдуть у гривню за курсом своєї події", () => {
    const saved = computeMonthlySaved({
      from: "2026-03-01",
      to: "2026-04-01",
      assets: [
        {
          id: "usd",
          name: "Долари",
          amount: 0,
          currency: "USD",
          kind: "fund",
          // Курс активу навмисно інший: на «Відкладено» він не впливає.
          fxRate: { uahPerUnit: 99, asOf: TODAY },
          events: [
            // поза вікном
            {
              id: "a",
              type: "contribution",
              date: "2026-02-28",
              amountMinor: 99_999,
              fxRate: { uahPerUnit: 40, asOf: "2026-02-28" },
            },
            // 300 $ × 40 − 50 $ × 42 = 12 000 − 2 100 = 9 900 ₴
            {
              id: "b",
              type: "contribution",
              date: "2026-03-01",
              amountMinor: 30_000,
              fxRate: { uahPerUnit: 40, asOf: "2026-03-01" },
            },
            {
              id: "c",
              type: "withdrawal",
              date: "2026-03-31",
              amountMinor: 5_000,
              fxRate: { uahPerUnit: 42, asOf: "2026-03-31" },
            },
            // межа `to` виключна
            {
              id: "d",
              type: "contribution",
              date: "2026-04-01",
              amountMinor: 77_777,
            },
          ],
        },
        {
          id: "eur",
          name: "Євро",
          amount: 0,
          currency: "EUR",
          kind: "fund",
          events: [
            {
              id: "e",
              type: "contribution",
              date: "2026-03-10",
              amountMinor: 10_000,
            },
          ],
        },
      ],
    });
    expect(saved.assetsMinor).toBe(990_000);
    expect(saved.totalMinor).toBe(990_000);
    expect(saved.noRateEventCount).toBe(1);
    expect(saved.byAsset).toEqual([
      { assetId: "usd", name: "Долари", minor: 990_000 },
    ]);
  });
});
