// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

/**
 * Cold-boot redirect-race regression guard (symptom #1 — "onboarding completion
 * doesn't stick"). On a hard reload the SQLite warm-cache backing
 * `shouldShowOnboarding()` is still booting; HubPage must render a splash and
 * defer the onboarding decision until storage is ready — never bounce a
 * returning user to `/welcome` against the empty pre-boot store.
 *
 * The hub composition (`HubHomeView`) and the standalone-route registry are
 * stubbed so this exercises only HubPage's guard ladder.
 */

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const real =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return { ...real, useNavigate: () => mockNavigate };
});

const mockShouldShowOnboarding = vi.fn<() => boolean>(() => false);
vi.mock("../onboarding/onboardingGate", () => ({
  shouldShowOnboarding: () => mockShouldShowOnboarding(),
}));

const { mockRenderStandaloneRoute } = vi.hoisted(() => ({
  mockRenderStandaloneRoute: vi.fn<(args: unknown) => ReactNode>(() => null),
}));
vi.mock("./StandaloneRoutes", () => ({
  renderStandaloneRoute: (args: unknown) => mockRenderStandaloneRoute(args),
}));

vi.mock("./HubHomeView", () => ({
  HubHomeView: () => <div data-testid="hub-home">hub</div>,
}));

const mockShell: {
  activeModule: string | null;
  user: { id: string } | null;
  authLoading: boolean;
} = { activeModule: null, user: null, authLoading: false };
vi.mock("./HubShellContext", () => ({
  useHubShell: () => mockShell,
}));

import { HubPage } from "./HubPage";
import {
  __resetStorageReadyForTests,
  markStorageBooting,
  markStorageReady,
} from "../db/storageReady";

function renderHubAtEntry(entry = "/") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <HubPage />
    </MemoryRouter>,
  );
}

/**
 * Рендер із НЕПОРОЖНЬОЮ історією: перший запис отримує `key === "default"`,
 * решта — власні ключі, і саме за цим `onAssistantClose` відрізняє прихід
 * із застосунку від прямого лінка.
 */
function renderHubWithHistory(entries: string[]) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <HubPage />
    </MemoryRouter>,
  );
}

/** `onAssistantClose`, переданий у реєстр standalone-маршрутів. */
function assistantClose(): () => void {
  const args = mockRenderStandaloneRoute.mock.calls.at(-1)?.[0] as {
    onAssistantClose: () => void;
  };
  return args.onAssistantClose;
}

/** `onLeaveAuth` («Поки що пропустити» на `/sign-in`). */
function leaveAuth(): () => void {
  const args = mockRenderStandaloneRoute.mock.calls.at(-1)?.[0] as {
    onLeaveAuth: () => void;
  };
  return args.onLeaveAuth;
}

function renderHubAtRoot() {
  return renderHubAtEntry("/");
}

describe("<HubPage /> — onboarding-redirect cold-boot gate", () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockShouldShowOnboarding.mockClear();
    mockShouldShowOnboarding.mockReturnValue(false);
    mockRenderStandaloneRoute.mockClear();
    mockRenderStandaloneRoute.mockReturnValue(null);
    mockShell.activeModule = null;
    mockShell.user = null;
    mockShell.authLoading = false;
    __resetStorageReadyForTests();
  });
  afterEach(() => {
    __resetStorageReadyForTests();
  });

  it("renders a splash and does NOT redirect while the persistent store is booting", () => {
    markStorageBooting();
    renderHubAtRoot();

    // Splash — neither the hub home nor a /welcome redirect.
    expect(screen.queryByTestId("hub-home")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    // The side-effecting onboarding gate must not be consulted pre-boot.
    expect(mockShouldShowOnboarding).not.toHaveBeenCalled();
  });

  it("після прогріву новачок одразу бачить Головну", () => {
    markStorageBooting();
    renderHubAtRoot();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockShouldShowOnboarding.mockReturnValue(true);
    act(() => {
      markStorageReady();
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("hub-home")).toBeInTheDocument();
  });

  it("renders the hub home (no redirect) for a returning user when storage is ready", () => {
    // storageReady defaults true; shouldShowOnboarding=false → hub, not /welcome.
    renderHubAtRoot();

    expect(screen.getByTestId("hub-home")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalledWith("/welcome", {
      replace: true,
    });
  });

  it("never bounces an AUTHENTICATED user to /welcome, even with the gate open", () => {
    // Аудит 2026-08-04, знахідка 5: `shouldShowOnboarding()` бачить лише
    // локальний стан. Користувач, який щойно увійшов на чистому пристрої
    // (дані на сервері, sync-pull ще не приїхав), отримував анонімний
    // splash «Це приклад» із кнопкою «У мене вже є акаунт».
    mockShouldShowOnboarding.mockReturnValue(true);
    mockShell.user = { id: "u1" };

    renderHubAtRoot();

    expect(screen.getByTestId("hub-home")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalledWith("/welcome", {
      replace: true,
    });
  });

  it("defers the onboarding decision until the session settles", () => {
    // Поки `authLoading` не осів, `user` порожній не тому що його немає, а
    // тому що `me` ще в польоті — редиректити на цій підставі не можна.
    mockShouldShowOnboarding.mockReturnValue(true);
    mockShell.authLoading = true;

    renderHubAtRoot();

    expect(screen.queryByTestId("hub-home")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockShouldShowOnboarding).not.toHaveBeenCalled();
  });

  it("redirects legacy ?module URLs to the active path while preserving hash", async () => {
    mockShell.activeModule = "finyk";
    renderHubAtEntry("/?module=legacy#cashflow");

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("/finyk#cashflow", {
        replace: true,
      }),
    );
    expect(mockRenderStandaloneRoute).not.toHaveBeenCalled();
  });

  it("renders standalone route output before onboarding checks", () => {
    mockRenderStandaloneRoute.mockReturnValue(
      <div data-testid="standalone-route">standalone</div>,
    );

    renderHubAtEntry("/pricing");

    expect(screen.getByTestId("standalone-route")).toBeInTheDocument();
    expect(mockRenderStandaloneRoute).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: "/pricing" }),
    );
    expect(mockShouldShowOnboarding).not.toHaveBeenCalled();
  });

  describe("onLeaveAuth", () => {
    beforeEach(() => {
      vi.spyOn(window.history, "state", "get").mockReturnValue({ idx: 1 });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("після заміни /login на /sign-in у новій вкладці відкриває Головну", () => {
      mockShouldShowOnboarding.mockReturnValue(true);
      vi.spyOn(window.history, "state", "get").mockReturnValue({ idx: 0 });
      render(
        <MemoryRouter
          initialEntries={[{ pathname: "/sign-in", key: "replaced" }]}
        >
          <HubPage />
        </MemoryRouter>,
      );

      act(() => leaveAuth()());

      expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
      expect(mockNavigate).not.toHaveBeenCalledWith(-1);
    });

    it("пропуск входу повертає до першого запису", () => {
      mockShouldShowOnboarding.mockReturnValue(true);
      renderHubWithHistory(["/", "/sign-in"]);

      act(() => leaveAuth()());

      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });

    it("гейт закритий: крок назад по історії, як і раніше", () => {
      mockShouldShowOnboarding.mockReturnValue(false);
      renderHubWithHistory(["/", "/sign-in"]);

      act(() => leaveAuth()());

      expect(mockNavigate).toHaveBeenCalledWith(-1);
      expect(mockNavigate).not.toHaveBeenCalledWith("/welcome", {
        replace: true,
      });
    });
  });

  // Звіт власника 2026-09-15: стрілка «Назад» у каталозі вела на хаб
  // незалежно від того, звідки прийшли, — тобто робила не те саме, що
  // свайп назад тим самим жестом історії.
  describe("onAssistantClose — крок назад, а не завжди хаб", () => {
    it("робить крок назад по історії, коли є куди", () => {
      renderHubWithHistory(["/", "/assistant"]);

      act(() => assistantClose()());

      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });

    it("веде на хаб лише з прямого лінка, у якого історії немає", () => {
      renderHubAtEntry("/assistant");

      act(() => assistantClose()());

      expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    });
  });
});
