/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mockKyivParts = vi.hoisted(() => ({
  fn: vi.fn(() => ({ year: 2026, month: 6, day: 24, hour: 9 })),
}));
vi.mock("@shared/lib/time/kyivTime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/lib/time/kyivTime")>()),
  getKyivDateParts: () => mockKyivParts.fn(),
}));

vi.mock("@shared/hooks", () => ({
  useShortcutGlyph: () => ({ modK: "Ctrl" }),
}));

// Presentational chrome — covered by their own suites. Stub to keep this
// suite focused on HubHeader's greeting / calm-mode / auth-button logic.
vi.mock("@shared/components/ui/ThemeSwitcher", () => ({
  ThemeSwitcher: () => <div data-testid="theme-switcher" />,
}));
vi.mock("@shared/components/ui/Tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("./BrandLogo", () => ({
  BrandLogo: () => <div data-testid="brand-logo" />,
}));
vi.mock("@shared/lib/modules/hubBus", () => ({
  emitHubBus: vi.fn(),
}));
vi.mock("@shared/lib/adapters/haptic", () => ({
  hapticTap: vi.fn(),
}));
vi.mock("./NotificationBell", () => ({
  NotificationBell: ({ notifications }: { notifications: unknown[] }) => (
    <div data-testid="bell" data-count={notifications.length} />
  ),
}));

import { HubHeader, daySummaryText } from "./HubHeader";
import { emitHubBus } from "@shared/lib/modules/hubBus";

function baseProps() {
  return {
    onOpenSearch: vi.fn(),
  };
}

describe("HubHeader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockKyivParts.fn.mockReturnValue({
      year: 2026,
      month: 6,
      day: 24,
      hour: 9,
    });
  });

  afterEach(() => cleanup());

  it("мова H: H1 головної - число й місяць, день тижня в підзаголовку, без привітання", () => {
    render(<HubHeader {...baseProps()} />);
    expect(screen.getByTestId("hub-header-title")).toHaveTextContent(
      /^24 червня$/,
    );
    expect(screen.getByTestId("hub-header-weekday")).toHaveTextContent(
      /^Середа$/,
    );
    expect(screen.queryByText(/Доброго|Доброї|Іван/)).toBeNull();
  });

  it("рядок «зараз · закрито» не рендериться, поки купи не змонтовані", () => {
    render(<HubHeader {...baseProps()} />);
    expect(screen.queryByText(/зараз/)).toBeNull();
  });

  it("рядок дня називає справи словом і не показує нуль закритих", () => {
    expect(daySummaryText(5, 0)).toBe("ще 5 справ на сьогодні");
    expect(daySummaryText(1, null)).toBe("ще 1 справа на сьогодні");
    expect(daySummaryText(3, 2)).toBe("ще 3 справи на сьогодні · закрито 2");
    expect(daySummaryText(0, 4)).toBe("відкритих справ немає · закрито 4");
  });

  it("opens the assistant chat via the hub bus", () => {
    render(<HubHeader {...baseProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "Відкрити Сержанта" }));
    expect(emitHubBus).toHaveBeenCalledWith("openChat", {
      message: null,
      autoSend: false,
    });
  });

  it("fires onOpenSearch when the search button is clicked", () => {
    const props = baseProps();
    render(<HubHeader {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Пошук" }));
    expect(props.onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("мова H: дві іконки в шапці, вхід для аноніма живе у tab bar", () => {
    render(<HubHeader {...baseProps()} />);
    expect(
      screen.queryByRole("button", { name: "Увійти в акаунт" }),
    ).not.toBeInTheDocument();
  });

  it("не рендерить меню «⋯»: тема й приватність живуть у Налаштуваннях (огляд 2026-09-04)", () => {
    render(<HubHeader {...baseProps()} />);
    expect(
      screen.queryByRole("button", { name: "Більше" }),
    ).not.toBeInTheDocument();
  });

  // PR-H2 (аудит 2026-09-13 хвиля 5): привітання було єдиним видимим
  // текстом на всіх чотирьох вкладках, назва вкладки жила лише в sr-only
  // `<h1>`. Після redesign v3 (мова H, перевалідація 2026-11-17) обіцянка
  // така: на «Головній» заголовок шапки - дата, на решті вкладок - назва
  // вкладки замість дати, без рядка дня тижня.
  it("на головній заголовок шапки - дата, не назва вкладки", () => {
    render(<HubHeader {...baseProps()} activeTab="dashboard" />);
    expect(screen.queryByText("Налаштування")).not.toBeInTheDocument();
    expect(screen.queryByText("Профіль")).not.toBeInTheDocument();
    expect(screen.queryByText("Звʼязки")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-header-weekday")).toBeInTheDocument();
  });

  it("без activeTab шапка поводиться як на головній", () => {
    render(<HubHeader {...baseProps()} />);
    expect(screen.queryByText("Налаштування")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-header-weekday")).toBeInTheDocument();
  });

  it.each([
    ["settings", "Налаштування"],
    ["profile", "Профіль"],
    ["reports", "Звʼязки"],
  ] as const)(
    "на вкладці %s заголовок шапки - назва вкладки замість дати",
    (tab, title) => {
      render(<HubHeader {...baseProps()} activeTab={tab} />);
      expect(screen.getByTestId("hub-header-title")).toHaveTextContent(title);
      expect(screen.getByTestId("hub-header-title")).toBeVisible();
      expect(
        screen.queryByTestId("hub-header-weekday"),
      ).not.toBeInTheDocument();
    },
  );

  it("forwards notifications to the bell", () => {
    render(
      <HubHeader
        {...baseProps()}
        notifications={[
          {
            id: "x",
            icon: "bell",
            title: "t",
            actionLabel: "a",
            onAction: vi.fn(),
          },
        ]}
      />,
    );
    expect(screen.getByTestId("bell")).toHaveAttribute("data-count", "1");
  });
});
