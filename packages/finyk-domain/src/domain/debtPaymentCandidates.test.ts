import { describe, expect, it } from "vitest";
import {
  findDebtPaymentCandidates,
  type DebtPaymentCandidatesInput,
  type DebtPaymentTxLike,
} from "./debtPaymentCandidates.js";

const tx = (
  id: string,
  amount: number,
  description: string,
  time = 2_000,
): DebtPaymentTxLike => ({ id, amount, description, time: time * 1_000_000 });

const run = (
  transactions: DebtPaymentTxLike[],
  over: Partial<DebtPaymentCandidatesInput<DebtPaymentTxLike>> = {},
) =>
  findDebtPaymentCandidates({
    kind: "receivable",
    item: { name: "Саша предущенко" },
    remaining: 10_000,
    linkedTxIds: [],
    ...over,
    transactions,
  });

const likelyIds = (r: ReturnType<typeof run>) =>
  r.filter((c) => c.likely).map((c) => c.tx.id);

describe("findDebtPaymentCandidates", () => {
  it("імʼя й прізвище з назви боргу: ймовірна навіть з іншою сумою", () => {
    const r = run([
      tx("other", 500_000, "Від: Олена К.", 2_002),
      tx("ret", 300_000, "Від: Саша Предущенко", 2_001),
    ]);
    expect(r.map((c) => c.tx.id)).toEqual(["ret", "other"]);
    expect(likelyIds(r)).toEqual(["ret"]);
  });

  it("одного імені замало, доки сума не дорівнює залишку", () => {
    const item = { name: "Борг Саші" };
    expect(likelyIds(run([tx("a", 20_000, "Від: Саша К.")], { item }))).toEqual(
      [],
    );
    expect(
      likelyIds(run([tx("b", 1_000_000, "Від: Саша К.")], { item })),
    ).toEqual(["b"]);
  });

  it("сама сума без імені не робить операцію ймовірною", () => {
    expect(likelyIds(run([tx("a", 1_000_000, "Зарплата")]))).toEqual([]);
  });

  it("той самий контрагент, що в операції виникнення; інший ініціал ні", () => {
    const item = {
      name: "Ремонт",
      linkedTxIds: ["src"],
      txLinks: { src: { role: "source" as const, amount: 10_000 } },
    };
    const r = run(
      [
        tx("src", -1_000_000, "Кому: Олександр П.", 1_000),
        tx("same", 200_000, "Від: Олександр П."),
        tx("else", 200_000, "Від: Олександр К."),
      ],
      { item, linkedTxIds: ["src"] },
    );
    expect(likelyIds(r)).toEqual(["same"]);
  });

  it("загальний опис без імені не вважає однаковими контрагентами", () => {
    const item = { name: "Ремонт", linkedTxIds: ["src"] };
    const r = run(
      [
        tx("src", -1_000_000, "Переказ на картку", 1_000),
        tx("in", 200_000, "Переказ на картку"),
      ],
      { item, linkedTxIds: ["src"] },
    );
    expect(likelyIds(r)).toEqual([]);
  });

  it("відсіває інший знак, привʼязані, давніші за виникнення і валютні", () => {
    const item = { name: "Саша предущенко", linkedTxIds: ["src"] };
    const r = run(
      [
        tx("src", -1_000_000, "Саша Предущенко", 1_000),
        tx("old", 1_000_000, "Від: Саша Предущенко", 900),
        tx("out", -1_000_000, "Саша Предущенко"),
        tx("manual_m1", 1_000_000, "Від: Саша Предущенко"),
        {
          ...tx("usd", 1_000_000, "Від: Саша Предущенко"),
          accountCurrencyCode: 840,
        } as DebtPaymentTxLike,
        tx("ok", 1_000_000, "Від: Саша Предущенко"),
      ],
      // Спадкова сира форма ключа ручного запису теж блокує `manual_m1`.
      { item, linkedTxIds: ["src", "m1"] },
    );
    expect(r.map((c) => c.tx.id)).toEqual(["ok"]);
  });

  it("відхилена лишається у списку, але не пропонується", () => {
    const r = run([tx("a", 1_000_000, "Від: Саша Предущенко")], {
      item: { name: "Саша предущенко", autoLinkDismissedTxIds: ["a"] },
    });
    expect(r).toEqual([expect.objectContaining({ likely: false })]);
  });

  it("борг: шукає витрату, імʼя в коментарі теж рахується", () => {
    const r = run(
      [
        { ...tx("a", -50_000, "Переказ на картку"), comment: "Марії Коваль" },
        tx("b", 50_000, "Від: Марія Коваль"),
      ],
      { kind: "debt", item: { name: "Марія Коваль" } },
    );
    expect(r.map((c) => [c.tx.id, c.likely])).toEqual([["a", true]]);
  });
});
