import { Suspense, type ReactNode } from "react";
import { lazyImport } from "../lib/lazyImport";
import { markOnboardingDone } from "../onboarding/onboardingGate";
import { PageLoader } from "./PageLoader";
import { RedirectTo } from "./RedirectTo";
import {
  ASSISTANT_PATH,
  CAPABILITIES_PATH,
  CHAT_PATH,
  DESIGN_PATH,
  LEGAL_COOKIES_PATH,
  LEGAL_OFFER_PATH,
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
  OFFLINE_PATH,
  PRICING_PATH,
  SERVER_ERROR_PATH,
  STATUS_PATH,
  PROFILE_PATH,
  RESET_PASSWORD_PATH,
  SIGN_IN_ALIAS_PATHS,
  SIGN_IN_PATH,
  VERIFY_EMAIL_PATH,
  WELCOME_PATH,
  isPathBasedModulePath,
} from "./appPaths";
import type { useAuth } from "../auth/AuthContext";
import { readNextParam } from "../auth/safeNextPath";

type AuthUser = ReturnType<typeof useAuth>["user"];

const AuthPage = lazyImport(() => import("../auth/AuthPage"), "AuthPage");
const CapabilitiesPage = lazyImport(
  () => import("../capabilities/CapabilitiesPage"),
  "CapabilitiesPage",
);
const ResetPasswordPage = lazyImport(
  () => import("../auth/ResetPasswordPage"),
  "ResetPasswordPage",
);
const VerifyEmailPage = lazyImport(
  () => import("../auth/VerifyEmailPage"),
  "VerifyEmailPage",
);
// Internal styleguide — dev-only. The `import.meta.env.DEV` guard lets Vite
// statically drop the `import()` (and the whole DesignShowcase chunk) from
// the production bundle, mirroring `ReactQueryDevtools` in `main.tsx`.
const DesignShowcase = import.meta.env.DEV
  ? lazyImport(() => import("../DesignShowcase"), "DesignShowcase")
  : null;
const AssistantCataloguePage = lazyImport(
  () => import("../AssistantCataloguePage"),
  "AssistantCataloguePage",
);
const PricingPage = lazyImport(() => import("../PricingPage"), "PricingPage");
const LegalPage = lazyImport(() => import("../legal/LegalPage"), "LegalPage");
const StatusPage = lazyImport(
  () => import("../status/StatusPage"),
  "StatusPage",
);
const HubChatPage = lazyImport(
  () => import("../hub/HubChatPage"),
  "HubChatPage",
);
const NotFoundPage = lazyImport(
  () => import("../errors/NotFoundPage"),
  "NotFoundPage",
);
const OfflinePage = lazyImport(
  () => import("../errors/OfflinePage"),
  "OfflinePage",
);
const ServerErrorPage = lazyImport(
  () => import("../errors/ServerErrorPage"),
  "ServerErrorPage",
);

export interface StandaloneRouteArgs {
  pathname: string;
  /** `location.search` (з `?`); потрібен `/sign-in` для параметра `next`. */
  search?: string;
  user: AuthUser;
  authLoading: boolean;
  storageReady: boolean;
  onLeaveAuth: () => void;
  onOpenAuth: () => void;
  onAssistantClose: () => void;
}

/**
 * A single URL-addressable surface that lives **outside** the Hub
 * composition. Each entry owns one path (or a small explicit set of
 * paths) and returns the JSX to render — or `null` to fall through to
 * the next entry.
 *
 * Web deep-dive 2026-05-03 §1.2 flagged the original 100-line
 * imperative `if (pathname === X)` ladder as fragile: adding a new
 * standalone surface required parallel edits in `appPaths.ts`,
 * `StandaloneRoutes.tsx`, and (sometimes) `useAppEffects.ts` with no
 * shared type to keep them in sync. The registry below collapses the
 * ladder into a typed list, the catch-all 404 lives once at the bottom,
 * and the registry now drives both dispatch and the 404 guard.
 */
interface StandaloneRoute {
  /** Path(s) this entry owns. `"*"` means "no path predicate — entry decides on its own". */
  readonly paths: ReadonlyArray<string>;
  readonly render: (args: StandaloneRouteArgs) => ReactNode;
}

/**
 * Typed factory for standalone-route entries. Acts as a discriminated-union
 * constructor: callers get full inference on `render`'s return type while
 * `paths` is pinned to a `ReadonlyArray<string>` literal. Using the factory
 * (rather than bare object literals) makes the registry self-documenting and
 * enables future tooling — e.g. a codegen step that reads `paths` at build
 * time to emit a sitemap or validate deep-link contracts.
 *
 * `STANDALONE_ROUTES` is built exclusively via this factory so that every
 * entry participates in the same discriminated-union shape checked by
 * `StandaloneRoutes.test.tsx`.
 */
export function defineStandaloneRoute<
  TPaths extends ReadonlyArray<string>,
>(entry: {
  readonly paths: TPaths;
  readonly render: (args: StandaloneRouteArgs) => ReactNode;
}): StandaloneRoute {
  return entry;
}

const STANDALONE_ROUTES: ReadonlyArray<StandaloneRoute> = [
  // `/` — маршрут лишається в реєстрі ЛИШЕ заради контракту відомих
  // шляхів (`STANDALONE_ROUTE_PATHS` живить 404-гвардію нижче). Рендером
  // кореня володіє `HubPage`.
  defineStandaloneRoute({
    paths: ["/"],
    render: () => null,
  }),

  // `/sign-in` is a URL-addressable auth entry. Already-authenticated
  // users landing here (e.g. from a stale link or from tapping "Вже маю
  // акаунт" after logging in on another tab) get redirected straight
  // back to `/` — no need to re-prompt for credentials they already
  // have. We defer the redirect until `authLoading` settles, otherwise
  // a freshly-mounted session would briefly bounce the user away from
  // the form before `user` hydrates.
  defineStandaloneRoute({
    paths: [SIGN_IN_PATH],
    render: ({ user, authLoading, onLeaveAuth, search }) => {
      if (!authLoading && user) {
        // PR-H7 (design-audit 2026-09-13): closes the local onboarding
        // gate exactly here — once a session is CONFIRMED (fresh sign-in
        // *or* an already-restored one), never before. `WelcomeScreen`
        // used to call `markOnboardingDone()` the instant "У мене вже є
        // акаунт" was tapped, before knowing whether the visitor actually
        // had one. A mistaken tap that then hit "Поки що пропустити"
        // (`onLeaveAuth`) landed on a hub with the FTUX gate already
        // closed forever — no splash, no "З чого почнемо?" hero, nothing.
        // Idempotent write; harmless if this render fires more than once
        // before `<RedirectTo>`'s effect navigates away.
        markOnboardingDone();
        // sec-18: `next` (відносний внутрішній шлях, `sanitizeNextPath`) —
        // куди повернути людину після входу; без нього чи з чужим – хаб.
        return <RedirectTo to={readNextParam(search ?? "") ?? "/"} />;
      }
      return (
        <Suspense fallback={<PageLoader />}>
          {/* AI-DANGER: обгортка — проміжний блок між `#root` і `MeshBackground`.
              Без явної висоти він auto, тож `h-app-dvh` (=`height:100%`) усередині
              резолвиться в `auto`, шел росте під контент, а `body{overflow:hidden}`
              просто зрізає низ — власний `overflow-y-auto` шела при цьому не має
              чого скролити. Саме так на 1280×720 ставав недосяжним футер із
              легальними лінками, а на 1280×633 — кнопка «Зареєструватися»
              (browser QA 2026-08-23). Той самий токен уже стоїть на `/legal/*`. */}
          <div className="h-app-dvh min-h-0">
            <AuthPage onContinueWithoutAccount={onLeaveAuth} />
          </div>
        </Suspense>
      );
    },
  }),

  // `/login`, `/signin`, `/auth` — muscle-memory / external-link
  // aliases for the auth entry. They used to fall through to the 404
  // page (live-deploy audit 2026-06-11); a hard redirect keeps the
  // canonical URL shape (`/sign-in`) in history and in the URL bar.
  defineStandaloneRoute({
    paths: SIGN_IN_ALIAS_PATHS,
    render: () => <RedirectTo to={SIGN_IN_PATH} />,
  }),

  // `/reset-password` is the Better Auth magic-link landing page. We
  // render it unconditionally — even for logged-in users — because the
  // token may belong to a different account they want to recover.
  defineStandaloneRoute({
    paths: [RESET_PASSWORD_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        {/* Висота — з тієї ж причини, що на `/sign-in`: цей екран теж стоїть
            на `MeshBackground` з власним `overflow-y-auto`. */}
        <div className="h-app-dvh min-h-0">
          <ResetPasswordPage />
        </div>
      </Suspense>
    ),
  }),

  // `/verify-email` — лендинг Better Auth після `GET /api/auth/verify-email`.
  // Рендеримо безумовно: на цю адресу приходять із поштового клієнта, і сесії
  // в цьому браузері може не бути взагалі (лист відкрили на іншому пристрої).
  // Гейт на `user` тут відрізав би саме той сценарій, заради якого сторінка
  // існує.
  defineStandaloneRoute({
    paths: [VERIFY_EMAIL_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        {/* Див. коментар на `/sign-in` — той самий скрол-контракт. */}
        <div className="h-app-dvh min-h-0">
          <VerifyEmailPage />
        </div>
      </Suspense>
    ),
  }),

  // `/profile` is a legacy deep-link target — profile actions now live
  // behind the bottom-nav `Профіль` tab inside the hub. Redirect to
  // the hub with the `profile` tab pre-activated so old links keep
  // working (and so the back button still pops the entry off history
  // instead of bouncing the user back here).
  defineStandaloneRoute({
    paths: [PROFILE_PATH],
    render: ({ user, authLoading }) => {
      if (authLoading) {
        return <PageLoader />;
      }
      if (!user) {
        return <RedirectTo to={SIGN_IN_PATH} />;
      }
      return <RedirectTo to="/?tab=profile" />;
    },
  }),

  // `/design` is the internal Design System 2.0 styleguide — it exposes
  // internal Hard Rules, raw tokens and per-section maturity (BETA) badges
  // that are not meant for end users. Gate it to dev builds: `DesignShowcase`
  // is `null` in production (see its dev-only declaration above), so the
  // route renders the 404 page there instead of the styleguide.
  defineStandaloneRoute({
    paths: [DESIGN_PATH],
    render: () =>
      DesignShowcase ? (
        <Suspense fallback={<PageLoader />}>
          <DesignShowcase />
        </Suspense>
      ) : (
        <Suspense fallback={<PageLoader />}>
          <NotFoundPage />
        </Suspense>
      ),
  }),

  // `/pricing` — Phase 0 monetization рейки: статична сторінка з тарифами
  // і waitlist-формою. Анонімна (auth не вимагається), бо основний
  // траффік — неавторизовані відвідувачі, які ще не зробили sign-up.
  // Обгортка забезпечує скрол-контракт без руху при відкритті екрана (H).
  defineStandaloneRoute({
    paths: [PRICING_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        <PricingPage />
      </Suspense>
    ),
  }),

  defineStandaloneRoute({
    paths: [
      LEGAL_PRIVACY_PATH,
      LEGAL_TERMS_PATH,
      LEGAL_COOKIES_PATH,
      LEGAL_OFFER_PATH,
    ],
    render: ({ pathname }) => (
      <Suspense fallback={<PageLoader />}>
        <div className="h-app-dvh min-h-0 overflow-hidden">
          <LegalPage pathname={pathname} />
        </div>
      </Suspense>
    ),
  }),

  // `/status` — public health page (PR-41). Anonymous: fetches
  // `/api/status` and renders per-component status badges. Founder-
  // Pulse + public-trust surface; must remain reachable without a
  // session so external monitors (and worried users) can sanity-check
  // the service.
  defineStandaloneRoute({
    paths: [STATUS_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        <div className="">
          <StatusPage />
        </div>
      </Suspense>
    ),
  }),

  // `/offline` — canonical offline surface (page-audit-10 F1 follow-up).
  // Directly navigable / deep-linkable / bookmarkable. The SW's offline
  // navigation fallback (`sw/cache.ts`'s `setCatchHandler`) already serves
  // the precached SPA shell for any uncached navigation while offline, so
  // this entry needs no additional SW wiring — once `/offline` is a real
  // client route, the existing fallback covers it for free. No auth gate:
  // an offline visitor may not have a resolved session yet.
  defineStandaloneRoute({
    paths: [OFFLINE_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        <OfflinePage />
      </Suspense>
    ),
  }),

  // `/500` — canonical unrecoverable-render-error surface. Mounted as the
  // top-level `<ErrorBoundary>` fallback in `main.tsx`; registered here too
  // so it stays directly navigable/deep-linkable for parity with `/offline`
  // (e.g. a support link that says "if this keeps happening, visit /500").
  defineStandaloneRoute({
    paths: [SERVER_ERROR_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        <ServerErrorPage />
      </Suspense>
    ),
  }),

  defineStandaloneRoute({
    paths: [ASSISTANT_PATH],
    render: ({ onAssistantClose }) => (
      <Suspense fallback={<PageLoader />}>
        <div className="">
          <AssistantCataloguePage onClose={onAssistantClose} />
        </div>
      </Suspense>
    ),
  }),

  // Каталог можливостей додатка. Замінив колишню «вступну екскурсію», що
  // лише переграла вітальний екран у read-only.
  defineStandaloneRoute({
    paths: [CAPABILITIES_PATH],
    render: ({ onAssistantClose }) => (
      <Suspense fallback={<PageLoader />}>
        <div className="">
          <CapabilitiesPage onClose={onAssistantClose} />
        </div>
      </Suspense>
    ),
  }),

  defineStandaloneRoute({
    paths: [CHAT_PATH],
    render: () => (
      <Suspense fallback={<PageLoader />}>
        <HubChatPage />
      </Suspense>
    ),
  }),

  // Старі закладки теж відкривають Головну.
  defineStandaloneRoute({
    paths: [WELCOME_PATH],
    render: () => <RedirectTo to="/" />,
  }),
];

/**
 * Static set of all paths owned by `STANDALONE_ROUTES`. Used by
 * `StandaloneRoutes.test.tsx` and by the 404 guard below. The Hub root `/`
 * is now conditionally owned by the landing-page entry (P1-3) — the
 * entry returns `null` for warm local-first / authed sessions so the
 * Hub home keeps rendering, and the marketing surface only shows for
 * fresh non-auth visitors.
 *
 * Public for tests only; runtime callers should use
 * `renderStandaloneRoute()`.
 */
export const STANDALONE_ROUTE_PATHS: ReadonlySet<string> = new Set(
  STANDALONE_ROUTES.flatMap((entry) => entry.paths),
);

// Returns the JSX for any URL-addressable surface that lives **outside**
// the hub composition (sign-in, reset, marketing pages, deep-link 404).
// Returns `null` when no standalone route matches — the caller (AppInner)
// then falls through to the hub home shell or the active-module shell.
//
// Kept as a plain function (not a component) so AppInner can dispatch
// on the result with a normal `if (standalone) return standalone` —
// returning a component would force every render through this branch.
export function renderStandaloneRoute(args: StandaloneRouteArgs): ReactNode {
  const { pathname } = args;

  for (const entry of STANDALONE_ROUTES) {
    if (entry.paths.includes(pathname)) {
      return entry.render(args);
    }
  }

  // Unknown paths get a 404 instead of silently showing the dashboard.
  // Exception: paths owned by a migrated path-based module (`/finyk`,
  // `/nutrition`, plus their nested URLs like `/finyk/budgets` or
  // `/nutrition/log`) — those are handled by `useHubNavigation` →
  // `<ActiveModuleView />` further down the App shell, **not** by
  // `renderStandaloneRoute`. Without this exemption, every entry into
  // a migrated module short-circuits into `<NotFoundPage />` (regression
  // introduced together with the old path allowlist + 0006 Phase 2
  // when path-based modules were not added to the standalone-route
  // surface map).
  //
  // `STANDALONE_ROUTE_PATHS` is the single source of truth for this guard.
  if (
    !STANDALONE_ROUTE_PATHS.has(pathname) &&
    !isPathBasedModulePath(pathname)
  ) {
    return (
      <Suspense fallback={<PageLoader />}>
        <NotFoundPage />
      </Suspense>
    );
  }

  return null;
}
