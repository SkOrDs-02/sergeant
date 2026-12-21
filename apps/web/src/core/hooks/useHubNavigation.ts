import { useCallback, useEffect, useState } from "react";
import { useSyncedFromKey } from "@shared/hooks/useSyncedFromKey";
import { isHubModuleId, type HubModuleId } from "@shared/lib/modules/hubNav";
import { useLocation, useNavigate } from "react-router-dom";
import { ANALYTICS_EVENTS, type ModuleOpenSource } from "@sergeant/shared";
import { capturePostHogEvent } from "../observability/posthog";
import { trackEvent } from "../observability/analytics";
import { recordModuleOpen } from "../lib/recentModules";
import { PATH_BASED_MODULE_IDS } from "../app/appPaths";
import {
  navigateAfterDialogBack,
  takeDismissedEntryForNavigation,
} from "@shared/hooks/useHistoryDismiss";
import { isHubRouteWarm } from "../app/hubRouteWarm";

/**
 * Subset of {@link VALID_MODULES} which has graduated from the legacy
 * `?module=<id>` URL contract to a top-level path-based one (initiative
 * 0006 §Phase 2). For these modules we (a) recognize `/<id>[/...]` as
 * `activeModule = id` and (b) emit clean `/<id>` URLs from
 * `openModule(id, { hash })` instead of `/?module=<id>#<hash>`.
 *
 * Single source of truth lives in `core/app/appPaths.ts` so the App
 * shell's standalone-route 404 fallback (`renderStandaloneRoute`) and
 * this hook agree on which URLs are owned by a module.
 */
const PATH_BASED_MODULES = PATH_BASED_MODULE_IDS;

// `HubModuleId` живе у `@shared/lib/modules/hubNav`; реекспортуємо для
// споживачів цього хука (ModuleShell / HubShellContext / useModuleRouteLoader).
export type { HubModuleId };

export interface OpenModuleOptions {
  hash?: string | null;
  /**
   * Звідки відкрито модуль — для `MODULE_OPENED` (базова лінія перед
   * віссю дії хабу, P3 `anti-slop-strategy.md`). Без значення → `other`.
   */
  source?: ModuleOpenSource | undefined;
}

export interface HubNavigation {
  activeModule: HubModuleId | null;
  openModule: (id: string | null | undefined, opts?: OpenModuleOptions) => void;
  goToHub: () => void;
  /**
   * History-aware "back" for the module header back button: steps back one
   * in-app entry when the browser history has one (idx > 0), otherwise falls
   * back to the hub. Distinct from {@link goToHub}, which always hard-navigates
   * to `/` (used by swipe-back and the module error boundary).
   */
  goBackOrHub: () => void;
  /**
   * Тап «на хаб» уже прийнято, а хаб ще рендериться у фоні. Модуль у цей
   * час показує екран завантаження, щоб тап мав видимий відгук одразу.
   */
  hubPending: boolean;
  /** Navigate to hub and scroll to the given module's settings section. */
  goToModuleSettings: (moduleId: HubModuleId) => void;
  moduleAnimClass: "module-enter" | "hub-enter";
}

function parseModule(value: string | null): HubModuleId | null {
  if (isHubModuleId(value)) return value;
  return null;
}

/**
 * Path-based module detection. `/<id>` and `/<id>/...` count; `/<id>foo`
 * does not (would otherwise alias `/finykprofile` → finyk). Returns the
 * first segment when it matches a `PATH_BASED_MODULES` id, else `null`.
 *
 * Why this is in addition to `?module=<id>` and not a replacement: legacy
 * deep-links (PWA installs, share-cards, push notifications) still ship
 * with `?module=<id>` URLs, and we keep them functional through Phase 5
 * cleanup. New navigation emits the clean URL — see `openModule`.
 */
function parsePathnameModule(pathname: string): HubModuleId | null {
  if (typeof pathname !== "string" || pathname.length < 2) return null;
  if (!pathname.startsWith("/")) return null;
  const firstSegment = pathname.slice(1).split("/", 1)[0] ?? "";
  if (!firstSegment) return null;
  if (!PATH_BASED_MODULES.has(firstSegment as HubModuleId)) return null;
  return firstSegment as HubModuleId;
}

/**
 * History depth within the current app session. React Router 7 stores an
 * incrementing `idx` on `window.history.state`; `idx > 0` means there is a
 * previous in-app entry we can safely `navigate(-1)` to (mobile-audit A5).
 */
function readHistoryIdx(): number {
  if (typeof window === "undefined") return 0;
  const state = window.history.state as { idx?: number } | null;
  return typeof state?.idx === "number" ? state.idx : 0;
}

export function useHubNavigation(): HubNavigation {
  const navigate = useNavigate();
  // Module entry is path/search driven. React Router is the canonical
  // location; a second native-location snapshot can be stale between rapid
  // clicks and incorrectly re-apply the previous module.
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);

  // Pathname wins over `?module=` — once a domain has migrated, the
  // path is the canonical contract and we don't want a stale
  // `?module=...` query param to override it.
  const initialModule =
    parsePathnameModule(location.pathname) ??
    parseModule(searchParams.get("module"));

  const [activeModule, setActiveModule] = useState<HubModuleId | null>(
    initialModule,
  );
  const [moduleAnimClass, setModuleAnimClass] = useState<
    "module-enter" | "hub-enter"
  >("module-enter");

  // AI-DANGER: без View Transitions між хабом і модулем. Обидві спроби
  // (репорти власника 2026-12-15) ламали навігацію:
  // - власний `document.startViewTransition` + `flushSync` не чекав
  //   data-роутер (lazy-маршрут, `startTransition`): анімувався модуль у
  //   модуль, хаб підмінявся під накладкою, тапи доїжджали до хаба;
  // - `navigate(to, { viewTransition: true })` чекає повного рендеру
  //   цільового екрана, і весь цей час браузер тримає заморожений кадр:
  //   на телефоні з реальними даними ~5 с без відгуку.
  // Вхідна анімація лишається CSS-класом `moduleAnimClass`, а
  // `activeModule` синхронізує `useSyncedFromKey` у рендері коміту маршруту.
  // Відгук на тап «на хаб» (репорти власника 2026-12-16). `hubPending`
  // комітиться одразу і показує скелет хаба, поки роутер довантажує
  // лінивий маршрут (холодний вхід у модуль за адресою).
  //
  // AI-CONTEXT: `flushSync: true`, а не типовий `startTransition` роутера.
  // У переході React рендерив хаб кілька разів до коміту (ймовірно, рендер
  // переривали термінові оновлення модуля, і він починався заново): на
  // замірі з наповненим профілем дашборд рендерився 5 разів, і хаб
  // з'являвся через 0,88 с після тапу; синхронно 2 рендери і 0,29 с (CPU ×6,
  // Фінік → хаб). Лінивий маршрут роутер
  // довантажує ДО коміту, а від порожнього екрана на випадок іншого
  // довантаження береже межа `Suspense` зі скелетом у `HubPage`.
  const [hubPending, setHubPending] = useState(false);
  const goToHub = useCallback(() => {
    setHubPending(true);
    const enter = (replace: boolean) =>
      navigate("/", { replace, flushSync: isHubRouteWarm() });
    if (navigateAfterDialogBack(() => enter(false))) return;
    enter(takeDismissedEntryForNavigation());
  }, [navigate]);

  const goBackOrHub = useCallback(() => {
    if (readHistoryIdx() > 0) {
      // A previous in-app entry exists — step back through history so the
      // deep-page → module-overview → hub chain unwinds naturally.
      navigate(-1);
      return;
    }
    // Fresh entry / deep link with no in-app history — land on the hub.
    goToHub();
  }, [navigate, goToHub]);

  const goToModuleSettings = useCallback(
    (moduleId: HubModuleId) => {
      capturePostHogEvent(ANALYTICS_EVENTS.MODULE_SETTINGS_OPENED, {
        module: moduleId,
      });
      setModuleAnimClass("hub-enter");
      setActiveModule(null);
      // `?tab=settings` is the source of truth for the Hub view (see
      // `useHubUIState.readViewFromSearch`). Without it, the URL hash
      // says `#settings-<id>` but the Hub still renders the Dashboard
      // tab — the user lands on hub home instead of the settings
      // section. The hash drives the in-tab scroll-to-anchor behaviour
      // (see `HubSettingsPage`'s `readSettingsSectionHash`), so we need
      // both the query param and the hash here.
      navigate(`/?tab=settings#settings-${moduleId}`, { replace: false });
    },
    [navigate],
  );

  const openModule = useCallback(
    (id: string | null | undefined, opts: OpenModuleOptions = {}) => {
      const nextId = String(id ?? "").trim();
      if (!isHubModuleId(nextId)) return;
      const typedId = nextId;
      let pathSuffix = "";
      try {
        const raw = opts.hash != null ? String(opts.hash).trim() : "";
        if (raw) {
          // All modules are path-based. Strip a legacy leading hash so old
          // callers can keep passing either "log" or "#log".
          const cleaned = raw.startsWith("#") ? raw.slice(1) : raw;
          pathSuffix = cleaned ? `/${cleaned}` : "";
        }
      } catch {
        /* ignore */
      }

      // Best-effort tracker for `prefetchCriticalModules` priority —
      // see `core/lib/recentModules.ts`. Storage failures are swallowed
      // there; nothing here cares about the result.
      recordModuleOpen(typedId);
      // Базова лінія перед віссю дії хабу (P3, рішення власника
      // 2026-08-07): «відкриття модуля як продуктова подія». Стріляє
      // ТУТ, а не в кожному вході окремо, бо крізь цю функцію проходять
      // усі шляхи — проп із головної, шина `hub:open-module`, PWA-shortcut
      // із сервіс-воркера. Джерело їде property-полем.
      trackEvent(ANALYTICS_EVENTS.MODULE_OPENED, {
        module: typedId,
        source: opts.source ?? "other",
      });
      navigate(`/${typedId}${pathSuffix}`, { replace: false });
    },
    [navigate],
  );

  const locKey = `${location.pathname}|${location.search}`;
  useSyncedFromKey(locKey, () => {
    const params = new URLSearchParams(location.search);
    const mod =
      parsePathnameModule(location.pathname) ??
      parseModule(params.get("module"));
    setModuleAnimClass(mod ? "module-enter" : "hub-enter");
    setActiveModule(mod);
  });

  // Будь-яка закомічена навігація (хаб, а також назад/вперед посеред
  // очікування) знімає екран завантаження. Ключ локації, а не шлях: перехід
  // на той самий URL теж дає новий ключ.
  useSyncedFromKey(location.key, () => setHubPending(false));

  // Стеля: навігація, що так і не закомітилась (помилка чанка, заблокований
  // маршрут), не повинна лишити екран завантаження назавжди.
  useEffect(() => {
    if (!hubPending) return undefined;
    const id = window.setTimeout(() => setHubPending(false), 8000);
    return () => window.clearTimeout(id);
  }, [hubPending]);

  return {
    activeModule,
    hubPending,
    openModule,
    goToHub,
    goBackOrHub,
    goToModuleSettings,
    moduleAnimClass,
  };
}
