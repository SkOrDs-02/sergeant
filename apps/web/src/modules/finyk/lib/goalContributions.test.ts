// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { GoalBudget } from "@sergeant/finyk-domain/domain/types";
import {
  clampSaved,
  formatContributionDate,
  isGoalArchived,
  isWithdrawal,
  maxWithdrawable,
  withArchivedAt,
} from "./goalContributions";

const c = (id: string, amountUah: number) => ({
  id,
  amountUah,
  date: "2026-11-01",
});

describe("goalContributions", () => {
  it("зняття це відʼємний внесок; зняти можна не більше відкладеного вручну", () => {
    expect(isWithdrawal(c("a", -5))).toBe(true);
    expect(isWithdrawal(c("a", 5))).toBe(false);
    expect(maxWithdrawable([c("a", 1000), c("b", -300)])).toBe(700);
    expect(maxWithdrawable([c("a", 100), c("b", -300)])).toBe(0);
    expect(maxWithdrawable(undefined)).toBe(0);
    expect(clampSaved(-40)).toBe(0);
    expect(clampSaved(40)).toBe(40);
  });

  it("архів: старі записи без поля активні, поле ставиться й знімається", () => {
    const g = {
      id: "g",
      type: "goal",
      name: "x",
      targetAmount: 1,
    } as GoalBudget;
    expect(isGoalArchived(g)).toBe(false);
    const archived = withArchivedAt(g, "2026-11-29");
    expect(isGoalArchived(archived)).toBe(true);
    const back = withArchivedAt(archived, undefined);
    expect("archivedAt" in back).toBe(false);
  });

  it("дата внеску людська, рік лише для інших років", () => {
    expect(formatContributionDate("2026-11-14", "2026-11-29")).toBe(
      "14 листопада",
    );
    expect(formatContributionDate("2025-11-14", "2026-11-29")).toBe(
      "14 листопада 2025",
    );
    expect(formatContributionDate("не дата", "2026-11-29")).toBe("не дата");
  });
});
