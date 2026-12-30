// @vitest-environment jsdom
/**
 * «Розібрати «Інше»» (спека finyk-smart-categorization, етап 4): один вибір
 * у групі створює правило й прибирає продавця з черги. Запис
 * правила йде крізь справжній `useFinykMerchantRules`.
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  merchantKeyOfTransaction,
  type MerchantRule,
} from "@sergeant/finyk-domain/lib/merchantRules";
import { useFinykMerchantRules } from "../../hooks/useFinykMerchantRules";
import {
  __resetMerchantCategoryDecisionsForTests,
  recordMerchantModelDecisions,
} from "../../lib/merchantCategoryDecisions";
import { OtherQueue } from "./OtherQueue";

vi.mock("../../../../core/db/storageReady", () => ({
  useStorageReady: () => true,
}));

function mkTx(id: string, description: string, amount: number): Transaction {
  return {
    id,
    amount,
    time: Math.floor(new Date("2026-06-04T12:00:00+03:00").getTime() / 1000),
    description,
    mcc: 0,
    source: "mono",
  } as Transaction;
}

const VECTOR = "ТОВ Вектор Плюс";
const POOL = [
  mkTx("a", VECTOR, -10_000),
  mkTx("b", VECTOR, -5_000),
  mkTx("c", "ZXQ Service", -40_000),
];
const setReviewOnly = vi.fn();
const savedRule = vi.fn();

function Harness({ limitReached = false }: { limitReached?: boolean }) {
  const [merchantRules, setMerchantRules] = useState<MerchantRule[]>([]);
  const rules = useFinykMerchantRules({ merchantRules, setMerchantRules });
  return (
    <OtherQueue
      filters={{
        poolTx: POOL,
        reviewCount: 3,
        reviewOnly: false,
        setReviewOnly,
      }}
      txCategories={{}}
      txSplits={{}}
      excludedTxIds={new Set()}
      merchantRules={rules.merchantRuleIndex}
      customCategories={[]}
      showBalance
      onCreateRule={(tx, categoryId) => {
        if (limitReached) return false;
        const change = rules.upsertMerchantRule({
          kind: "expense",
          merchantKey: merchantKeyOfTransaction(tx),
          categoryId,
          label: String(tx.description),
        });
        savedRule(change?.rule);
        return change !== null;
      }}
    />
  );
}

function openQueue() {
  fireEvent.click(screen.getByRole("button", { name: "Розібрати «Інше» · 2" }));
  return screen.getByRole("dialog", { name: "Розібрати «Інше»" });
}

function suggest(confidence: number) {
  recordMerchantModelDecisions([
    {
      merchantKey: merchantKeyOfTransaction(POOL[0]!),
      categoryId: "home",
      confidence,
    },
  ]);
}

describe("OtherQueue", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetMerchantCategoryDecisionsForTests();
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("показує продавців від найбільшої суми, з кількістю операцій", () => {
    render(<Harness />);
    const rows = within(openQueue()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("ZXQ Service");
    expect(rows[1]).toHaveTextContent(VECTOR);
    expect(rows[1]).toHaveTextContent("2 операції");
    expect(rows[1]).toHaveTextContent(/150/);
  });

  it("вибір категорії створює правило, прибирає групу й лишає фокус в аркуші", () => {
    render(<Harness />);
    const sheet = openQueue();
    fireEvent.click(within(sheet).getByRole("button", { name: /ZXQ/ }));
    fireEvent.click(screen.getByRole("button", { name: "Транспорт" }));
    expect(savedRule).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        categoryId: "transport",
        label: "ZXQ Service",
      }),
    );
    expect(within(sheet).queryByText("ZXQ Service")).toBeNull();
    expect(sheet.contains(document.activeElement)).toBe(true);
  });

  it("«Поставити» на підказці моделі розбирає продавця одним тапом", () => {
    suggest(0.6);
    render(<Harness />);
    const sheet = openQueue();
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Поставити «Дім і ремонт»" }),
    );
    expect(savedRule).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ categoryId: "home", label: VECTOR }),
    );
    expect(within(sheet).queryByText(VECTOR)).toBeNull();
  });

  it("«Не те» ховає підказку, продавець лишається в черзі", () => {
    suggest(0.6);
    render(<Harness />);
    const sheet = openQueue();
    fireEvent.click(within(sheet).getByRole("button", { name: /^Не те/ }));
    expect(within(sheet).queryByText(/Схоже на/)).toBeNull();
    expect(within(sheet).getByText(VECTOR)).toBeInTheDocument();
    expect(savedRule).not.toHaveBeenCalled();
  });

  it("правило не створено (ліміт): група лишається", () => {
    render(<Harness limitReached />);
    const sheet = openQueue();
    fireEvent.click(within(sheet).getByRole("button", { name: /ZXQ/ }));
    fireEvent.click(screen.getByRole("button", { name: "Транспорт" }));
    expect(within(sheet).getByText("ZXQ Service")).toBeInTheDocument();
  });

  it("після останнього продавця аркуш каже, що все розібрано", () => {
    render(<Harness />);
    const sheet = openQueue();
    for (const name of [/ZXQ/, /Вектор/]) {
      fireEvent.click(within(sheet).getByRole("button", { name }));
      fireEvent.click(screen.getByRole("button", { name: "Транспорт" }));
    }
    expect(
      within(sheet).getByText("Усіх продавців розібрано"),
    ).toBeInTheDocument();
  });

  it("«Показати операції списком» вмикає наявний фільтр", () => {
    render(<Harness />);
    fireEvent.click(
      within(openQueue()).getByRole("button", {
        name: "Показати операції списком",
      }),
    );
    expect(setReviewOnly).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
