/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  resetVisualKeyboardInsetAdapter,
  setVisualKeyboardInsetAdapter,
} from "@sergeant/shared";
import { BottomNavRow } from "../layout/bottomNavRow";
import { ModuleBottomNav } from "./ModuleBottomNav";

const items = [
  {
    id: "overview",
    label: "Overview",
    icon: <span aria-hidden>O</span>,
  },
  {
    id: "stats",
    label: "Stats",
    icon: <span aria-hidden>S</span>,
  },
] as const;

describe("ModuleBottomNav", () => {
  it.each([0, 320])("рядок над меню при висоті клавіатури %i", (inset) => {
    setVisualKeyboardInsetAdapter(() => inset);
    render(
      <BottomNavRow.Provider value={<button>Тренування</button>}>
        <ModuleBottomNav
          items={items}
          activeId="overview"
          onChange={vi.fn()}
          module="finyk"
          ariaLabel="Module sections"
        />
      </BottomNavRow.Provider>,
    );
    const row = screen.queryByText("Тренування");
    if (inset) expect(row).toBeNull();
    else expect(row?.nextElementSibling).toBe(screen.getByRole("navigation"));
  });

  afterEach(() => {
    cleanup();
    resetVisualKeyboardInsetAdapter();
  });

  it("renders as a bottom-nav-shell — inset, rounded, framed", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const nav = screen.getByRole("navigation", { name: "Module sections" });
    const statsTab = screen.getByRole("button", { name: "Stats" });

    expect(nav.className).toContain("bottom-nav-shell");
    expect(nav.className).toContain("bg-panel");
    expect(nav.className).toContain("border");
    expect(statsTab.className).toContain("justify-center");
  });

  // Low-vision (200% кореневого тексту): фіксована висота треку зрізала підпис
  // активного таба до 0px (`tests/a11y/low-vision.spec.ts`). Трек має лише
  // МІНІМУМ 60px (64px на coarse), тож росте разом із текстом, а на 100%
  // виглядає як раніше. JSDOM не рахує layout, тому стережемо контракт класів;
  // поведінку міряє Playwright-спек.
  it("трек нав-бару має мінімальну, а не фіксовану висоту", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const track = screen.getByRole("navigation", { name: "Module sections" })
      .firstElementChild?.firstElementChild as HTMLElement;

    expect(track).toHaveClass("min-h-[60px]", "pointer-coarse:min-h-[64px]");
    expect(track.className).not.toMatch(/(?:^|[\s:])h-\[\d+px\]/);
  });

  it("active tab uses ink and weight without an accent fill", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const activeTab = screen.getByRole("button", { name: "Overview" });
    const inactiveTab = screen.getByRole("button", { name: "Stats" });

    expect(activeTab).toHaveAttribute("aria-current", "page");
    expect(activeTab.className).toContain("text-text");
    expect(inactiveTab.className).toContain("text-muted");
    expect(activeTab.firstElementChild?.className).not.toContain("bg-finyk");
  });

  it("shows every label, matching Hub navigation", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const activeVisualLabel = screen.getByText("Overview", {
      selector: "span:not(.sr-only)",
    });
    const inactiveVisualLabel = screen.getByText("Stats", {
      selector: "span:not(.sr-only)",
    });
    expect(activeVisualLabel.className).toContain("max-w-full");
    expect(inactiveVisualLabel.className).toContain("max-w-full");
  });

  // Founder-аудит R1 (2026-09-11): grid-колонки вже рівні
  // (`repeat(N, minmax(0,1fr))`), але видима "пілюля" — внутрішній
  // `<span>` — мала різну ширину для активного (`w-full`) і неактивного
  // (`px-2`, ≈38px) стану. Через це зазор МІЖ ПІЛЮЛЯМИ стрибав залежно
  // від того, який таб активний (≈90.7px між двома неактивними проти
  // ≈47.3px між активною і сусідньою на 390px/3-табовому наві — Рутина).
  // Єдиний спосіб тримати зазор постійним — дати пілюлі ОДНАКОВИЙ бокс
  // в обох станах, тож і в тесті ми звіряємо саме бокс, а не колір.
  it("gives the active and inactive pill the identical box, so the gap between pills can't shift with the active tab (R1 fix, 2026-09-11)", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const activePill = screen.getByRole("button", { name: "Overview" })
      .firstElementChild as HTMLElement;
    const inactivePill = screen.getByRole("button", { name: "Stats" })
      .firstElementChild as HTMLElement;

    // Regression guard: both pills must claim the FULL column box —
    // `w-full`/`h-full` — regardless of active state. Before the fix the
    // inactive pill was `px-2` sized to content instead, which is exactly
    // the class this assertion would catch (verified by reverting the
    // inactive branch back to `px-2` locally: this assertion goes red).
    expect(activePill.className).toContain("w-full");
    expect(activePill.className).toContain("h-full");
    expect(inactivePill.className).toContain("w-full");
    expect(inactivePill.className).toContain("h-full");
  });

  // Підпис ніколи не ріжеться і не переноситься: колонка не вужча за нього,
  // а кегль при 200% тексту обмежує `nav-label`. Чи влазить меню в екран,
  // міряє `nav-label-fit.spec.ts` рендером.
  it("keeps a label whole on one line at any text size", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const activeVisualLabel = screen.getByText("Overview", {
      selector: "span:not(.sr-only)",
    });
    expect(activeVisualLabel).toHaveClass("nav-label", "whitespace-nowrap");
    expect(activeVisualLabel.className).not.toContain("text-ellipsis");
    expect(activeVisualLabel.className).not.toContain("overflow-hidden");
  });

  it("calls onChange when a nav item is clicked", () => {
    const onChange = vi.fn();
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={onChange}
        module="fizruk"
        ariaLabel="Module sections"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(onChange).toHaveBeenCalledWith("stats");
  });

  it("renders tablist semantics with aria-selected and panel controls", () => {
    const tabItems = items.map((item) => ({
      ...item,
      panelId: `${item.id}-panel`,
    }));
    render(
      <ModuleBottomNav
        items={tabItems}
        activeId="stats"
        onChange={vi.fn()}
        module="routine"
        role="tablist"
        ariaLabel="Module tabs"
      />,
    );

    expect(screen.getByRole("tablist")).toBeInTheDocument();
    const activeTab = screen.getByRole("tab", { name: "Stats" });
    expect(activeTab).toHaveAttribute("aria-selected", "true");
    expect(activeTab).toHaveAttribute("aria-controls", "stats-panel");
    expect(activeTab).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "tabindex",
      "-1",
    );
  });

  it("supports Arrow, Home and End navigation for tablists", () => {
    const onChange = vi.fn();
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={onChange}
        module="routine"
        role="tablist"
        ariaLabel="Module tabs"
      />,
    );

    const overview = screen.getByRole("tab", { name: "Overview" });
    const stats = screen.getByRole("tab", { name: "Stats" });

    overview.focus();
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(stats).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith("stats");

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(overview).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith("overview");

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(stats).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith("stats");
  });

  it("shows the unread badge only on inactive items", () => {
    render(
      <ModuleBottomNav
        items={[
          { ...items[0], badge: true },
          { ...items[1], badge: true },
        ]}
        activeId="overview"
        onChange={vi.fn()}
        module="nutrition"
        ariaLabel="Module sections"
      />,
    );

    const inactiveIcon = screen.getByRole("button", { name: "Stats" })
      .firstElementChild as HTMLElement;
    expect(inactiveIcon.querySelector(".bg-nutrition")).toBeInTheDocument();
    const activeIcon = screen.getByRole("button", { name: "Overview" })
      .firstElementChild as HTMLElement;
    expect(activeIcon.querySelector(".bg-nutrition")).toBeNull();
  });

  it("slides out of view and drops out of the tab order while the keyboard is open (spec § design decision 2)", () => {
    setVisualKeyboardInsetAdapter((active) => (active ? 320 : 0));
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    // `aria-hidden` removes the whole subtree from the accessibility
    // tree — the standard `getByRole` queries can no longer see it, so
    // this is itself proof the hide worked. `{ hidden: true }` opts
    // back in to assert on the underlying DOM state; the accessible
    // *name* also zeroes out on an aria-hidden element (dom-accessibility-api
    // follows the element's own hidden state even with `hidden: true`),
    // so this query drops the `name` filter — there's only one `<nav>`.
    const nav = screen.getByRole("navigation", { hidden: true });
    expect(nav).toHaveAttribute("aria-label", "Module sections");
    expect(nav).toHaveAttribute("aria-hidden", "true");
    expect(nav.className).toContain("translate-y-full");
    expect(nav.className).toContain("pointer-events-none");
    expect(
      screen.getByRole("button", { name: "Overview", hidden: true }),
    ).toHaveAttribute("tabindex", "-1");
    expect(
      screen.getByRole("button", { name: "Stats", hidden: true }),
    ).toHaveAttribute("tabindex", "-1");
  });

  it("stays visible and reachable when the keyboard is closed", () => {
    setVisualKeyboardInsetAdapter(() => 0);
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const nav = screen.getByRole("navigation", { name: "Module sections" });
    expect(nav).not.toHaveAttribute("aria-hidden");
    expect(nav.className).not.toContain("translate-y-full");
  });
});

// Regression: founder report 2026-07-31 — «в модулях іноді не спрацьовують
// кнопки в навбарі: клікаються, але не перемикається сторінка». react-router
// v7 navigates inside `React.startTransition`, which deliberately keeps the
// current screen mounted instead of revealing a new Suspense fallback — so a
// tab whose lazy chunk is still cold produced zero feedback for the whole
// download. The nav now paints the tap immediately and warms the chunk on
// pointer-down.
describe("ModuleBottomNav — tap feedback while the route is still committing", () => {
  afterEach(() => {
    cleanup();
    resetVisualKeyboardInsetAdapter();
  });

  it("highlights the tapped tab before the host commits activeId", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const stats = screen.getByRole("button", { name: "Stats" });
    expect(stats).not.toHaveAttribute("aria-current", "page");

    // `activeId` intentionally stays "overview" — the host has not committed.
    fireEvent.click(stats);

    expect(stats).toHaveAttribute("aria-current", "page");
    expect(stats).toHaveAttribute("data-pending", "true");
    expect(
      screen.getByRole("button", { name: "Overview" }),
    ).not.toHaveAttribute("aria-current", "page");
  });

  it("drops the optimistic highlight once the route commits", () => {
    const { rerender } = render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    rerender(
      <ModuleBottomNav
        items={items}
        activeId="stats"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const stats = screen.getByRole("button", { name: "Stats" });
    expect(stats).toHaveAttribute("aria-current", "page");
    expect(stats).not.toHaveAttribute("data-pending");
  });

  it("does not mark the already-active tab as pending", () => {
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={vi.fn()}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const overview = screen.getByRole("button", { name: "Overview" });
    fireEvent.click(overview);
    expect(overview).not.toHaveAttribute("data-pending");
  });

  it("warms the target page on pointer-down, ahead of the click", () => {
    const onPrefetch = vi.fn();
    const onChange = vi.fn();
    render(
      <ModuleBottomNav
        items={items}
        activeId="overview"
        onChange={onChange}
        onPrefetch={onPrefetch}
        module="finyk"
        ariaLabel="Module sections"
      />,
    );

    const stats = screen.getByRole("button", { name: "Stats" });
    fireEvent.pointerDown(stats);
    expect(onPrefetch).toHaveBeenCalledWith("stats");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(stats);
    expect(onChange).toHaveBeenCalledWith("stats");
  });
});
