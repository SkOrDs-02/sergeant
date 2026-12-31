import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSyncedFromKey } from "@shared/hooks/useSyncedFromKey";
import { useBrowserLocation } from "./useBrowserLocation";
import { readProfileSectionHash } from "../profile/profileSectionNavigation";

export type HubView = "dashboard" | "reports" | "profile" | "settings";

const VALID_VIEWS = new Set<string>([
  "dashboard",
  "reports",
  "profile",
  "settings",
]);

function readViewFromSearch(search: string): HubView {
  try {
    const param = new URLSearchParams(search).get("tab");
    if (param && VALID_VIEWS.has(param)) return param as HubView;
  } catch {
    /* SSR / non-browser */
  }
  return "dashboard";
}

// Onboarding is now a URL-addressable route (`/welcome`) owned by
// `AppInner`; it no longer lives in hub UI state. The chat panel was
// also lifted out to its own route (`/chat`) — see `HubChatPage` — so
// this hook tracks only search/hub-view.
export interface HubUIState {
  searchOpen: boolean;
  /**
   * Запит, з яким пошук відкрили ззовні (палітра команд → «Шукати „…“»).
   * Порожній для звичайного відкриття; скидається разом із закриттям.
   */
  searchQuery: string;
  hubView: HubView;
  setHubView: (
    view: HubView,
    options?: { syncUrl?: boolean; hash?: string },
  ) => void;
  setSearchOpen: (value: boolean) => void;
  /** Відкрити пошук із готовим запитом (порожній — як `setSearchOpen(true)`). */
  openSearch: (query?: string) => void;
  closeSearch: () => void;
  /**
   * Пошук ініціює навігацію: закрити його, щойно `location.key` зміниться.
   * Кличе `useCloseAfterNavigation` перед `navigate`.
   */
  closeSearchAfterNavigation: () => void;
}

export function useHubUIState(): HubUIState {
  const [searchOpenRaw, setSearchOpenRaw] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const routerLocation = useLocation();
  // `location.key`, з якого пошук ініціював навігацію (тап по хіту), або
  // `null`. Щойно ключ інший, пошук закритий у тому самому рендері.
  //
  // AI-CONTEXT: закриття ПІСЛЯ навігації (`useCloseAfterNavigation`, захист
  // від відкату історії на холодному чанку) раніше жило лише всередині
  // пошуку. Але зміна адреси розмонтовує головну разом із пошуком у тому ж
  // коміті, тож його ефект не встигав викликати `onClose`, і `ModuleShell`
  // малював власний порожній пошук поверх щойно відкритого модуля (кадри
  // Фініка 2026-11-18, і холодний, і теплий чанк). Тепер намір «закрити
  // після навігації» тримає цей хук у `RootLayout`, який не розмонтовується.
  // Відкриття пошуку з модуля через `goToHub` + `openSearch` наміру не
  // ставить, тож перехід на хаб пошук не закриває.
  const [closeAfterKey, setCloseAfterKey] = useState<string | null>(null);
  // Рендер-час (як `getDerivedStateFromProps`), а не ефект: модуль, що
  // монтується на новому маршруті, не встигає намалювати пошук навіть на кадр.
  useSyncedFromKey(routerLocation.key, () => {
    if (closeAfterKey === null) return;
    setSearchOpenRaw(false);
    setSearchQuery("");
    setCloseAfterKey(null);
  });
  const searchOpen =
    searchOpenRaw &&
    (closeAfterKey === null || closeAfterKey === routerLocation.key);
  const setSearchOpen = useCallback((value: boolean) => {
    if (!value) setSearchQuery("");
    setCloseAfterKey(null);
    setSearchOpenRaw(value);
  }, []);
  const openSearch = useCallback((query: string = "") => {
    setSearchQuery(query);
    setCloseAfterKey(null);
    setSearchOpenRaw(true);
  }, []);
  const routerKey = routerLocation.key;
  const closeSearchAfterNavigation = useCallback(
    () => setCloseAfterKey(routerKey),
    [routerKey],
  );
  const location = useBrowserLocation(routerLocation);
  const navigate = useNavigate();
  const [hubView, setHubViewRaw] = useState<HubView>(() =>
    readViewFromSearch(location.search),
  );

  // Keep latest location accessible to a stable `setHubView` callback so
  // we can preserve pathname + hash without re-creating the callback on
  // every location change (which would break referential equality for
  // `HubBottomNav`'s `onChange` prop).
  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  const setHubView = useCallback(
    (view: HubView, options?: { syncUrl?: boolean; hash?: string }) => {
      setHubViewRaw(view);

      if (options?.syncUrl === false) return;

      // Sync the tab to URL search params so deep-links and back button work.
      // CRITICAL: must go through react-router's `navigate` — calling
      // `window.history.pushState` directly does NOT notify the
      // `createBrowserRouter` data router (it owns its own history and only
      // listens for `popstate`), which desyncs `useLocation()` consumers
      // across the tree. The visible failure mode: subsequent `navigate()`
      // calls (e.g. clicking «Увійти» → `/sign-in`) change the URL but the
      // rendered view stays on `HubHomeView` because `AppInner`'s
      // `useLocation().pathname` still reads the stale pre-`pushState`
      // value, so `renderStandaloneRoute` falls through. See
      // `docs/initiatives/0006-frontend-routing-and-code-split.md`.
      const current = locationRef.current;
      const params = new URLSearchParams(current.search);
      params.delete("digestWeek");
      if (view === "dashboard") {
        params.delete("tab");
      } else {
        params.set("tab", view);
      }
      const qs = params.toString();
      navigate(
        {
          pathname: current.pathname,
          search: qs ? `?${qs}` : "",
          // Підрозділ Профілю — явна ціль цього переходу, не наступних
          // натискань на вкладки. Початковий history entry лишається для Back.
          hash:
            options?.hash ??
            (readProfileSectionHash(current.hash) ? "" : current.hash),
        },
        { replace: false },
      );

      // NOTE: scroll-to-top on tab switch is handled by `HubMainContent`
      // на внутрішньому scroll-контейнері `PullToRefresh`. Раніше тут стояв
      // `window.scrollTo({ top: 0, behavior: "smooth" })`, але документ
      // взагалі не скролиться (#root = `100dvh` + HubHomeView `overflow-hidden`),
      // і виклик `smooth`-скролу на iOS Safari / Capacitor триггерив візуальний
      // viewport jump: на мить зʼявлявся UI-бар браузера, верх отримував зайвий
      // safe-area простір, а низ підрізав bottom-nav (user feedback 2026-05-13).
    },
    [navigate],
  );

  // Re-sync `hubView` when URL search params change (back/forward, external navigate).
  useSyncedFromKey(location.search, () => {
    setHubViewRaw(readViewFromSearch(location.search));
  });

  const closeSearch = useCallback(() => setSearchOpen(false), [setSearchOpen]);

  return {
    searchOpen,
    searchQuery,
    hubView,
    setHubView,
    setSearchOpen,
    openSearch,
    closeSearch,
    closeSearchAfterNavigation,
  };
}
