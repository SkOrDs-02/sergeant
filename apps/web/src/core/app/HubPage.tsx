import { Suspense, useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useBrowserLocation } from "../hooks/useBrowserLocation";
import { shouldShowOnboarding } from "../onboarding/onboardingGate";
import { useStorageReady } from "../db/storageReady";
import { useHubShell } from "./HubShellContext";
import { renderStandaloneRoute } from "./StandaloneRoutes";
import { HubHomeView } from "./HubHomeView";
import { HubPendingSkeleton } from "./HubPendingSkeleton";
import { markHubRouteWarm } from "./hubRouteWarm";
import { RedirectTo } from "./RedirectTo";
import { SIGN_IN_PATH, WELCOME_PATH } from "./appPaths";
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
 *  3. Onboarding redirect (first-time visitors → `/welcome`)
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

  // The SQLite warm-cache that backs `shouldShowOnboarding()` boots
  // asynchronously; on a hard reload it is still empty when this guard first
  // runs. Gate the onboarding decision on it so a returning user is not bounced
  // to `/welcome` before the persistent store resolves. See
  // `core/db/storageReady.ts`.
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
    if (shouldShowOnboarding()) {
      navigate(WELCOME_PATH, { replace: true });
      return;
    }
    if (location.key !== "default") {
      navigate(-1);
      return;
    }
    navigate("/", { replace: true });
  }, [navigate, location.key]);

  const leaveWelcome = useCallback(() => {
    navigate("/", { replace: true });
  }, [navigate]);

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
    onLeaveWelcome: leaveWelcome,
    onOpenAuth: openAuth,
    onAssistantClose,
  });
  if (standalone) {
    return <>{standalone}</>;
  }

  // 3. First-time visitors → /welcome — but only once the persistent store AND
  //    the session have resolved.
  //
  //    `shouldShowOnboarding()` reads (and, when it finds existing data, writes)
  //    the SQLite-backed warm-cache; evaluating it against the empty pre-boot
  //    store falsely redirects a returning user to `/welcome` on every hard
  //    reload. Render the splash until ready, then decide.
  //
  //    `authLoading` is part of the same gate because the decision needs the
  //    session too — see the `shell.user` guard below. Both resolve in
  //    parallel and the storage boot (lazy ~700 KB chunk + SQLite init) is the
  //    slower of the two, so waiting for the session costs no extra phase.
  if (!shell.activeModule) {
    if (!storageReady || shell.authLoading) {
      return (
        <div className="flex min-h-dvh flex-col bg-bg">
          <HubPendingSkeleton />
        </div>
      );
    }
    // `/welcome` is the ANONYMOUS cold-start surface: a demo dashboard plus
    // «Почати» / «У мене вже є акаунт». `shouldShowOnboarding()` is purely
    // local (done-flag + local-data heuristic) and knows nothing about auth,
    // so a user who had just signed in on a clean device — data on the server,
    // nothing local yet — was bounced into that splash and offered to log into
    // the account they were already using (аудит 2026-08-04, знахідка 5).
    // An authenticated user is by definition not a first-time visitor; the Hub
    // has its own first-run guidance (`inFtuxSession` → «З чого хочеш
    // почати?») for a freshly created account.
    if (!shell.user && shouldShowOnboarding()) {
      return <RedirectTo to={WELCOME_PATH} />;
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
        authLoading={shell.authLoading}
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
