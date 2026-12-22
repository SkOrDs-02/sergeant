// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { __resetHubBusForTests } from "@shared/lib/modules/hubBus";
import { StreakMilestoneTracker } from "./dashboardCards";
import { STORAGE_KEYS } from "@sergeant/shared";

beforeEach(() => {
  localStorage.clear();
  __resetHubBusForTests();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  __resetHubBusForTests();
});

describe("StreakMilestoneTracker", () => {
  it("на хабі нічого не малює: серія живе в Рутині", () => {
    localStorage.setItem(
      STORAGE_KEYS.ROUTINE_QUICK_STATS,
      JSON.stringify({ streak: 5 }),
    );
    const { container } = render(<StreakMilestoneTracker />);
    expect(container.firstChild).toBeNull();
  });
});
