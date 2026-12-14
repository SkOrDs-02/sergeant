// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UpcomingSubscriptionSheet } from "./UpcomingSubscriptionSheet";
import type { SheetCandidateTx } from "./UpcomingSubscriptionSheet";
import type { SubscriptionChargeCandidate } from "@sergeant/finyk-domain/domain/subscriptionCandidates";

afterEach(cleanup);

function cand(
  id: string,
  description: string,
  matchedToken: string | null,
): SubscriptionChargeCandidate<SheetCandidateTx> {
  return {
    tx: { id, amount: -8629, time: 1_765_000_000, description },
    score: 2,
    likely: false,
    matchedToken,
  };
}

function renderSheet(
  candidates: SubscriptionChargeCandidate<SheetCandidateTx>[],
  onPick = vi.fn(),
) {
  render(
    <UpcomingSubscriptionSheet
      open
      onClose={() => {}}
      name="sh.systems"
      amountText="86,29 ₴"
      dueHint="через 3 дні"
      dueDateLabel="17 грудня"
      candidates={candidates}
      canRemember
      showBalance
      onPick={onPick}
      onEdit={() => {}}
      onDelete={() => {}}
    />,
  );
  return onPick;
}

describe("UpcomingSubscriptionSheet: запамʼятати слово", () => {
  it("одне слово на всі рядки: підпис називає його, вибір його зберігає", () => {
    const onPick = renderSheet([cand("a", "SH.SYSTEMS", "sh.systems")]);
    expect(screen.getByText(/Запамʼятати «sh\.systems»/)).toBeTruthy();
    fireEvent.click(screen.getByText("SH.SYSTEMS"));
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "sh.systems",
    );
  });

  it("різні слова: підпис загальний, кожен рядок зберігає своє, без слова нічого", () => {
    const onPick = renderSheet([
      cand("a", "SH.SYSTEMS", "sh.systems"),
      cand("b", "SHSYS HOSTING", "shsys"),
      cand("c", "PADDLE.NET", null),
    ]);
    expect(screen.getByText(/слово з назви операції/)).toBeTruthy();
    fireEvent.click(screen.getByText("SHSYS HOSTING"));
    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "b" }),
      "shsys",
    );
    fireEvent.click(screen.getByText("PADDLE.NET"));
    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "c" }),
      null,
    );
  });
});
