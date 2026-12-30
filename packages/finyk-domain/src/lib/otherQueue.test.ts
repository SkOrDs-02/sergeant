import { describe, expect, it } from "vitest";
import type { Transaction } from "../domain/types";
import { buildMerchantRuleIndex } from "./merchantRules";
import { buildOtherQueue } from "./otherQueue";

function tx(
  id: string,
  description: string,
  amount: number,
  extra: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    amount,
    description,
    time: 1_780_000_000,
    mcc: 0,
    source: "mono",
    ...extra,
  } as Transaction;
}

const A1 = tx("a1", "ТОВ Вектор Плюс", -10_000);
const A2 = tx("a2", "ТОВ Вектор Плюс 2", -5_000, { time: 1_780_100_000 });
const B = tx("b", "ZXQ Service", -40_000);
const build = (
  transactions: Transaction[],
  rest: Partial<Parameters<typeof buildOtherQueue>[0]> = {},
) => buildOtherQueue({ transactions, txCategories: {}, ...rest });

describe("buildOtherQueue", () => {
  it("групує за мерчантом, сортує за сумою, підпис бере з найновішої", () => {
    const [first, second] = build([A1, A2, B]);
    expect(first).toMatchObject({ label: "ZXQ Service", count: 1 });
    expect(second).toMatchObject({
      label: "ТОВ Вектор Плюс 2",
      count: 2,
      totalMinor: 15_000,
      latest: A2,
    });
  });

  it("пропускає впізнане, надходження, ручні, виключені, розбиті й змінені", () => {
    expect(
      build(
        [
          tx("known", "Сільпо", -100),
          tx("income", "ZXQ Service", 100),
          tx("manual", "ZXQ Service", -100, { manual: true }),
          tx("digits", "4149 0000", -100),
          tx("hidden", "ZXQ Service", -100),
          tx("split", "ZXQ Service", -100),
          tx("chosen", "ZXQ Service", -100),
        ],
        {
          excludedTxIds: new Set(["hidden"]),
          txSplits: { split: [{ categoryId: "food", amount: 1 }] },
          txCategories: { chosen: "other" },
        },
      ),
    ).toEqual([]);
  });

  it("правило прибирає групу, навіть коли воно веде в «Інше»", () => {
    const [group] = build([B]);
    for (const categoryId of ["home", "other"]) {
      const merchantRules = buildMerchantRuleIndex([
        {
          id: "mr_1",
          kind: "expense",
          merchantKey: group!.merchantKey,
          categoryId,
          label: "ZXQ",
          createdAt: "2026-12-30",
          updatedAt: "2026-12-30",
        },
      ]);
      expect(build([B], { merchantRules })).toEqual([]);
    }
  });

  it("впевнена відповідь моделі прибирає групу, невпевнена лишає", () => {
    const key = build([B])[0]!.merchantKey;
    const decide = (confidence: number) => ({
      modelDecisions: { [key]: { categoryId: "home", confidence } },
    });
    expect(build([B], decide(0.8))).toEqual([]);
    expect(build([B], decide(0.79))).toHaveLength(1);
  });

  it("сума валютного рахунку без курсу не додається до гривень", () => {
    const usd = tx("usd", "ZXQ Service", -700, { accountCurrencyCode: 840 });
    expect(build([B, usd])[0]).toMatchObject({ count: 2, totalMinor: 40_000 });
  });
});
