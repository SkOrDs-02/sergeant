// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { HubHeroBlock } from "./HubHeroBlock";
import { hasViewedFinykAnalytics } from "../onboarding/useChecklistSignals";

const { openActionMock } = vi.hoisted(() => ({
  openActionMock: vi.fn(),
}));

// Частковий мок: `useChecklistSignals` питає статус сесії через
// `useSessionReady` → `AuthContext`, а той читає інші експорти `hubNav`
// (`HUB_MODULE_IDS`). Підміняємо лише навігацію з дією.
vi.mock("@shared/lib/modules/hubNav", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/lib/modules/hubNav")>()),
  openHubModuleWithAction: openActionMock,
}));
vi.mock("../onboarding/FirstActionSheet", () => ({
  FirstActionHeroCard: ({ onDismiss }: { onDismiss: () => void }) => (
    <button type="button" onClick={onDismiss}>
      first action
    </button>
  ),
}));
vi.mock("../onboarding/ReEngagementCard", () => ({
  ReEngagementCard: ({ onContinue }: { onContinue: () => void }) => (
    <button type="button" onClick={onContinue}>
      reengagement
    </button>
  ),
}));
vi.mock("./BankHistoryFactsCard", () => ({
  BankHistoryFactsCard: ({ enabled }: { enabled: boolean }) =>
    enabled ? <div>bank facts</div> : null,
}));
vi.mock("./dashboard/dashboardCards", () => ({
  StreakMilestoneTracker: () => <div>streak</div>,
}));

type HubHeroProps = ComponentProps<typeof HubHeroBlock>;

const defaultOnboardingState: HubHeroProps["onboardingState"] = {
  hero: null,
  reason: "none",
  candidates: [],
  showFirstAction: false,
  showTodayFocus: false,
  showReengagement: false,
  dismissFirstAction: vi.fn(),
};

function renderHero(overrides: Partial<HubHeroProps> = {}) {
  const props: HubHeroProps = {
    hasRealEntry: false,
    onboardingState: defaultOnboardingState,
    reengagement: { show: false, daysInactive: 0 },
    dismissReengagement: vi.fn(),
    nowPile: null,
    activeModules: [],
    signedIn: false,
    inFirstWeek: false,
    ...overrides,
  };
  return { ...render(<HubHeroBlock {...props} />), props };
}

describe("HubHeroBlock", () => {
  // `markFinykAnalyticsViewed` пише в localStorage, а не в мок, тож без
  // очистки прапорець протікав би між тестами й робив перевірки
  // залежними від порядку виконання.
  beforeEach(() => {
    localStorage.clear();
  });

  it("gives re-engagement priority over every other hero", () => {
    const { props } = renderHero({
      reengagement: { show: true, daysInactive: 14 },
      onboardingState: {
        ...defaultOnboardingState,
        showFirstAction: true,
      },
    });

    expect(screen.getByText("reengagement")).toBeInTheDocument();
    expect(screen.queryByText("first action")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("reengagement"));
    expect(props.dismissReengagement).toHaveBeenCalled();
  });

  it("до першого запису показує лише перші справи", () => {
    renderHero({
      nowPile: <p>today focus</p>,
      activeModules: ["finyk", "fizruk"],
      signedIn: true,
    });
    expect(screen.getByText("first action")).toBeInTheDocument();
    expect(screen.queryByText("today focus")).not.toBeInTheDocument();
    expect(screen.queryByText("streak")).not.toBeInTheDocument();
    expect(screen.queryByText("bank facts")).not.toBeInTheDocument();
    expect(screen.queryByTestId("newcomer-timeline")).not.toBeInTheDocument();
  });

  it("після першого запису віддає місце купі «Зараз»", () => {
    renderHero({ hasRealEntry: true, nowPile: <p>today focus</p> });
    expect(screen.getByText("today focus")).toBeInTheDocument();
    expect(screen.getByText("streak")).toBeInTheDocument();
    expect(screen.queryByText("first action")).not.toBeInTheDocument();
  });

  it("enables bank facts for a signed-in Finyk user regardless of account age (window counts from the Mono connection, В-2)", () => {
    const late = renderHero({
      hasRealEntry: true,
      activeModules: ["finyk"],
      signedIn: true,
      inFirstWeek: false,
    });
    expect(screen.getByText("bank facts")).toBeInTheDocument();
    late.unmount();

    renderHero({
      hasRealEntry: true,
      activeModules: ["finyk"],
      signedIn: false,
      inFirstWeek: true,
    });
    expect(screen.queryByText("bank facts")).not.toBeInTheDocument();
  });

  it("keeps the newcomer card after the first entry during the first week (В-1)", () => {
    const first = renderHero({
      hasRealEntry: true,
      activeModules: ["finyk"],
      signedIn: true,
      inFirstWeek: true,
    });
    expect(screen.getByTestId("newcomer-timeline")).toBeInTheDocument();
    first.unmount();

    renderHero({
      hasRealEntry: true,
      activeModules: ["finyk"],
      signedIn: true,
      inFirstWeek: false,
    });
    expect(screen.queryByTestId("newcomer-timeline")).not.toBeInTheDocument();
  });

  it("forwards checklist actions", () => {
    renderHero({
      hasRealEntry: true,
      checklist: {
        moduleId: "routine",
        steps: [
          {
            id: "s1",
            label: "Крок",
            done: false,
            provenByData: false,
            action: "log_meal",
          },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Відкрити: Крок" }));
    expect(openActionMock).toHaveBeenCalledWith("routine", "log_meal");
    expect(hasViewedFinykAnalytics()).toBe(false);
  });

  it("checklist row navigates without marking the step done", () => {
    renderHero({
      hasRealEntry: true,
      checklist: {
        moduleId: "finyk",
        steps: [
          {
            id: "s2",
            label: "Аналітика",
            done: false,
            provenByData: false,
            action: "view_analytics",
          },
        ],
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Відкрити: Аналітика" }),
    );
    expect(hasViewedFinykAnalytics()).toBe(false);
    expect(openActionMock).toHaveBeenCalledWith("finyk", "view_analytics");
  });
});
