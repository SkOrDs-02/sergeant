// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "@finyk/lib/monoMirrorReader";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "@finyk/lib/sqliteReader";
import { FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY } from "@sergeant/finyk-domain/storage-keys";
import { WeekTransferNotice } from "./WeekTransferNotice";
import { readWeekTransferHint } from "./weekTransferHint";

const WEEK_KEY = "2026-05-04";
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const tx = (id: string, amount: number, iso: string, accountId: string) => ({
  id,
  amount,
  time: sec(iso),
  accountId,
  description: "Переказ на картку",
});

const PAIR = [
  tx("out", -12_000_000, "2026-05-06T10:00:00Z", "card-a"),
  tx("in", 12_000_000, "2026-05-06T10:01:00Z", "card-b"),
];

function seed(prefs: Record<string, unknown> = {}) {
  __setFinykMonoMirrorCacheForTests({
    transactions: [
      ...PAIR,
      // Переказ людині: другої ноги немає, тож це справжня витрата.
      tx("person", -500_000, "2026-05-07T10:00:00Z", "card-a"),
      // Пара іншого тижня.
      tx("old-out", -700_000, "2026-04-29T10:00:00Z", "card-a"),
      tx("old-in", 700_000, "2026-04-29T10:01:00Z", "card-b"),
    ] as never[],
    accounts: [],
    refreshedAt: "2026-05-11T00:00:00.000Z",
  });
  __setFinykSqliteStateCacheForTests({
    refreshedAt: "2026-05-11T00:00:00.000Z",
    ...prefs,
  });
}

beforeEach(() => {
  localStorage.clear();
  clearFinykMonoMirrorCache();
  clearFinykSqliteCache();
  seed();
});

describe("непозначені перекази у звіті тижня", () => {
  it("рахує лише пари цього тижня, переказ людині не чіпає", () => {
    expect(readWeekTransferHint(WEEK_KEY)).toBe(120_000);
    expect(readWeekTransferHint("2026-04-27")).toBe(7_000);
    expect(readWeekTransferHint("2026-05-11")).toBe(0);
  });

  it("мовчить про позначені, приховані й відхилені перекази", () => {
    seed({
      txCategories: { out: "internal_transfer", in: "internal_transfer" },
    });
    expect(readWeekTransferHint(WEEK_KEY)).toBe(0);
    seed({ hiddenTransactions: ["out"] });
    expect(readWeekTransferHint(WEEK_KEY)).toBe(0);
    seed({ excludedStatTxIds: ["out"] });
    expect(readWeekTransferHint(WEEK_KEY)).toBe(0);
    seed();
    localStorage.setItem(
      FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
      JSON.stringify(["in"]),
    );
    expect(readWeekTransferHint(WEEK_KEY)).toBe(0);
  });

  it("мовчить, поки збережені категорії ще не прочитано", () => {
    clearFinykSqliteCache();
    expect(readWeekTransferHint(WEEK_KEY)).toBe(0);
  });

  it("називає суму й веде в операції того самого тижня", () => {
    render(<WeekTransferNotice weekKey={WEEK_KEY} />, {
      wrapper: MemoryRouter,
    });
    expect(screen.getByText(/перекази між твоїми рахунками/)).toHaveTextContent(
      /120\s000/,
    );
    expect(
      screen.getByRole("link", { name: "Перевірити перекази" }),
    ).toHaveAttribute(
      "href",
      "/finyk/transactions?from=2026-05-04&to=2026-05-10",
    );
  });
});
