// @vitest-environment jsdom
/**
 * Запис, доданий заднім числом, несе лише день (штамп 12:00 UTC). Рядок не
 * показує вигаданий час «14:00»; справжній час (сьогодні, банк) лишається.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TxRow, type TxRowTx } from "./TxRow";

afterEach(cleanup);

function mkTx(overrides: Partial<TxRowTx> = {}): TxRowTx {
  return {
    id: "tx-1",
    amount: -25000,
    description: "Кава",
    mcc: 0,
    categoryId: "food",
    time: Math.floor(new Date("2026-06-04T09:15:00Z").getTime() / 1000),
    currencyCode: 980,
    ...overrides,
  };
}

describe("TxRow: час рядка", () => {
  it("банківська операція показує час за Києвом", () => {
    const { container } = render(<TxRow tx={mkTx()} />);
    expect(container.querySelector("time")?.textContent).toBe("12:15");
  });

  it("ручний запис із плейсхолдером дня (12:00 UTC) не показує час", () => {
    const { container } = render(
      <TxRow
        tx={mkTx({
          _manual: true,
          time: Math.floor(
            new Date("2026-06-04T12:00:00.000Z").getTime() / 1000,
          ),
        })}
      />,
    );
    expect(container.querySelector("time")).toBeNull();
  });

  it("ручний запис зі справжнім часом показує його", () => {
    const { container } = render(<TxRow tx={mkTx({ _manual: true })} />);
    expect(container.querySelector("time")?.textContent).toBe("12:15");
  });
});
