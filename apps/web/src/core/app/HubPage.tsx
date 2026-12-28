import { Suspense, useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useBrowserLocation } from "../hooks/useBrowserLocation";
import { useStorageReady } from "../db/storageReady";
import { useHubShell } from "./HubShellContext";
import { renderStandaloneRoute } from "./StandaloneRoutes";
import { HubHomeView } from "./HubHomeView";
import { HubPendingSkeleton } from "./HubPendingSkeleton";
import { markHubRouteWarm } from "./hubRouteWarm";
import { RedirectTo } from "./RedirectTo";
import { SIGN_IN_PATH } from "./appPaths";
import { clearSessionExpired } from "../auth/sessionExpiredMarker";

/**
 * Hub page — catch-all child route for hub home + standalone routes.
 *
 * Initiative 0006 Phase 5: with the `RootLayout + Outlet` pattern,
 * per-module routes (`/finyk/*`, `/fizruk/*`, etc.) are separate
 * children of RootLayout. This component handles everything else:
 *
 *  1. Legacy `?module=X` redirect → `/${X}` (path-based URL)
 *  2. Standalone routes (sign-in, welcome, pricing, legal, etc.)
 *  3. Після завантаження Головна показує записи або перші дії.
 *  4. Hub home (dashboard)
 */
export function HubPage() {
  useEffect(() => {
    markHubRouteWarm();
  }, []);
  const location = useLocation();
  const browserLocation = useBrowserLocation(location);
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(browserLocation.search);

  const shell = useHubShell();

  const storageReady = useStorageReady();

  const openAuth = useCallback(
    () => navigate(SIGN_IN_PATH, { flushSync: true }),
    [navigate],
  );

  // «Поки що пропустити» на /sign-in (same logic as legacy AppInner):
  const leaveAuth = useCallback(() => {
    // sec-18: людина свідомо обирає анонімний режим – повторний вхід більше
    // не нав'язуємо (дані пристрою лишаються в її партиції).
    clearSessionExpired();
    if (location.key !== "default") {
      navigate(-1);
      return;
    }
    navigate("/", { replace: true });
  }, [navigate, location.key]);

  // Стрілка «Назад» у каталогах (`/assistant`, `/capabilities`).
  //
  // Було безумовне `navigate("/")`, тобто на хаб — незалежно від того,
  // звідки прийшли. Але каталог відкривають із трьох різних місць:
  // «?» у композері чату, Налаштування → «Що вміє Сержант» і глибокий
  // лінк. У перших двох хаб — не та сторінка, яку людина лишила, і
  // свайп-назад (той самий `history.back()`) поводився інакше за
  // стрілку. Тепер обидва жести роблять одне й те саме: крок назад по
  // історії, а `/` лишається запасним виходом рівно для входу, що
  // історії не має (`location.key === "default"` — прямий лінк).
  const onAssistantClose = useCallback(() => {
    if (location.key !== "default") {
      navigate(-1);
      return;
    }
    navigate("/", { replace: true });
  }, [navigate, location.key]);

  // 1. Legacy `?module=X` → path-based redirect.
  //    Preserves hash so module-level compat shims can handle it.
  if (shell.activeModule && searchParams.has("module")) {
    const hash = browserLocation.hash;
    return <RedirectTo to={`/${shell.activeModule}${hash}`} />;
  }

  // 2. Standalone routes (sign-in, welcome, pricing, legal, etc.)
  const standalone = renderStandaloneRoute({
    pathname: browserLocation.pathname,
    search: browserLocation.search,
    user: shell.user,
    authLoading: shell.authLoading,
    storageReady,
    onLeaveAuth: leaveAuth,
    onOpenAuth: openAuth,
    onAssistantClose,
  });
  if (standalone) {
    return <>{standalone}</>;
  }

  // Чекаємо на дані та сесію, щоб не показувати порожній старт завчасно.
  if (!shell.activeModule) {
    if (!storageReady || shell.authLoading) {
      return (
        <div className="flex min-h-dvh flex-col bg-bg">
          <HubPendingSkeleton />
        </div>
      );
    }
  }

  // 4. Hub home (dashboard)
  //
  // AI-CONTEXT: `goToHub` комітить хаб синхронно (`flushSync` у
  // `useHubNavigation`), а синхронний рендер, що впав на лінивому імпорті,
  // показує фолбек найближчої межі `Suspense`. Над `<Outlet />` такої межі
  // немає, тож без цієї обгортки вийшов би порожній екран; з нею буде
  // скелет хаба. Відомі ліниві частини хаба мають свої межі нижче.
  const hubFallback = (
    <div className="flex min-h-dvh flex-col bg-bg">
      <HubPendingSkeleton />
    </div>
  );
  return (
    <Suspense fallback={hubFallback}>
      <HubHomeView
        ui={shell.ui}
        user={shell.user}
        onOpenAuth={openAuth}
        canInstall={shell.canInstall}
        onInstall={shell.onInstall}
        onDismissInstall={shell.onDismissInstall}
        updateAvailable={shell.updateAvailable}
        onApplyUpdate={shell.onApplyUpdate}
        openModule={shell.openModule}
        shortcutsOpen={shell.shortcutsOpen}
        onCloseShortcuts={shell.onCloseShortcuts}
      />
    </Suspense>
  );
}
