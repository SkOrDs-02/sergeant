import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { lazyDefault, lazyImport } from "../lib/lazyImport";
import { useTheme } from "@shared/hooks/useTheme";
import { useKeyboardShortcutsModal } from "@shared/components/ui/KeyboardShortcutsModal";
import { useCommandPaletteControls } from "@shared/components/ui/CommandPalette";
import { SkipLink } from "@shared/components/ui/SkipLink";
import { useToast } from "@shared/hooks/useToast";
import { useModalDialogOpen } from "@shared/hooks/useDialogFocusTrap";
import {
  HUB_OPEN_SEARCH_EVENT,
  openHubModuleWithAction,
  type HubOpenSearchDetail,
} from "@shared/lib/modules/hubNav";
import { MODULE_PRIMARY_ACTION } from "@shared/lib/modules/moduleQuickActions";
import { useAuth } from "../auth/AuthContext";
import { useOpenSignIn } from "../auth/useOpenSignIn";
import { useActivationV2Boot } from "../activation";
import { NpsSurveyGate } from "../feedback/useNpsSurveyTrigger";
import { AnalyticsConsentGate } from "../observability/AnalyticsConsentGate";
import { AppLockGate } from "../security/AppLockGate";
import { usePendingDeletion } from "../profile/usePendingDeletion";
import { useAppLockContext } from "../security/AppLockContext";
import { isPrivateContentHidden } from "../security/useAppLock";
import { useFormDraftLifecycle } from "../security/useFormDraftLifecycle";
import { FORM_DRAFT_IDS, peekFormDraft } from "@shared/lib/storage/formDrafts";
import { useLatestRef } from "@shared/hooks/useLatestRef";
import { setFlag, useFlag } from "../lib/featureFlags";
import { useDemoCommands } from "./useDemoCommands";
import { HubChatOverlay } from "../hub/HubChatOverlay";
import {
  HubChatOverlayProvider,
  useHubChatOverlay,
  useHubChatOverlayState,
} from "../hub/useHubChatOverlay";
import { STATUS_PATH, isLegalRoutePath, titleForPath } from "./appPaths";
import { useHubKeyboardShortcuts } from "../hooks/useHubKeyboardShortcuts";
import { useBrowserLocation } from "../hooks/useBrowserLocation";
import { useHubNavigation } from "../hooks/useHubNavigation";
import { useHubUIState } from "../hooks/useHubUIState";
import { usePwaActions } from "../hooks/usePwaActions";
import { useAppEffects } from "./useAppEffects";
import { RedirectTo } from "./RedirectTo";
import { sessionExpiredRedirectTarget } from "./sessionExpiredRedirect";
import { DbBusyScreen, useDbIsBusyElsewhere } from "./DbBusyScreen";
import { usePwaInstall } from "./usePwaInstall";
import { useSWUpdate } from "./useSWUpdate";
import { useRestoreWebPush } from "./useRestoreWebPush";
// AI-CONTEXT: чотири модульні boot-кластери — ЛІНИВІ, і це не
// оптимізація «про всяк випадок». Вони самі по собі невидимі
// (рендерять `null`, працюють лише під автентифікованою чи demo-сесією),
// тож на них ніщо не чекає очима. Але статично вони дотягувались до
// `core/db/sqlite.ts` і `@sergeant/db-schema/sqlite`, а ті імпортують
// `drizzle-orm` — який `manualChunks` склеює в ОДИН чанк `vendor-sqlite`.
// Через це рівно одне eager-ребро звідси клало ~69 kB brotli на критичний
// шлях. Розбір: `docs/work/specs/tech-debt/frontend.md` § eager-бюджет.
const NutritionBootCluster = lazyDefault(
  () => import("../../modules/nutrition/hooks/NutritionBootCluster"),
);
const FinykBootCluster = lazyDefault(
  () => import("../../modules/finyk/hooks/FinykBootCluster"),
);
const FizrukBootCluster = lazyDefault(
  () => import("../../modules/fizruk/hooks/FizrukBootCluster"),
);
const RoutineBootCluster = lazyDefault(
  () => import("../../modules/routine/hooks/RoutineBootCluster"),
);
import { useProfileWriteThroughBoot } from "../profile/useProfileWriteThroughBoot";
import { useAnalyticsConsentBoot } from "../observability/useAnalyticsConsentBoot";
import { useActiveModulesSync } from "../hub/useActiveModulesSync";
import { useHubPrefsSync } from "../settings/useHubPrefsSync";
import { useDeviceTimeZoneSync } from "../settings/useDeviceTimeZoneSync";
import { HubShellProvider, type HubShellValue } from "./HubShellContext";
import { ErrorBoundary } from "../ErrorBoundary";

// Side-effect-only children rendered for EVERY session — автентизованої,
// демо й анонімної. Всі вкладені boot-хуки резолвлять свій storage-id через
// `useLocalUserId`, а він покриває всі три випадки (auth-id, синтетичний
// `demo-local`, `LOCAL_ANON_USER_ID`), тож монтування прогріває SQLite
// read-кеш, на який спираються екрани модуля — і транзитивно картки Hub
// Reports, що читають той самий кеш, не відкриваючи модуль.
//
// Fizruk and Routine previously only booted their SQLite read path inside
// their own module shell (`FizrukApp.tsx`, `useRoutineAppState.ts`), so the
// Hub Reports "Тренування" / "Звички" cards — which read the same warm
// cache directly — stayed empty until the user opened that module at least
// once. Finyk's read/mirror boots likewise rebuild the derived Hub
// quick-stats snapshot after login.
//
// Each cluster renders `null` and is gated behind `<Suspense fallback={null}>`,
// so the extra async hop costs no visible render — only a short delay before
// the warm cache starts filling.
// Each cluster gets its own Suspense boundary so a chunk that fails to load
// only costs that module its warm cache, not all four.
// Гейта по auth тут свідомо НЕМАЄ, і це не недогляд.
//
// Донедавна тут стояло власне дзеркало того, що `useLocalUserId` умів на
// момент написання. Спека `anonymous-local-first-persistence.md` додала
// `LOCAL_ANON_USER_ID`, оновила резолвер — і лишила дзеркало. Два місця з
// одним предикатом розійшлись, як і мали.
//
// Ціна розходження: анонімний відвідувач не монтував жодного boot-хука, тож
// dual-write контекст не реєструвався, і FTUX-пресет на хабі («Яку звичку
// почнемо?») ДЕТЕРМІНОВАНО падав у «Не вдалося зберегти» — головна кнопка
// першого досвіду не мала куди писати. Знахідка founder-а 2026-08-10.
//
// Дублювати предикат не треба взагалі: кожен із семи хуків усередині
// кластерів уже виходить на `!userId`, а `useLocalUserId` віддає `null`
// рівно поки сесія в польоті. Тобто «не бутити, доки не знаємо id» тримає
// сам резолвер — на один рівень нижче, де його неможливо забути оновити.
function BootGate({ children }: { children: ReactNode }) {
  /*
    AI-DANGER: `Suspense` тут НЕ досить, і це поширена хиба. Він ловить
    лише ОЧІКУВАННЯ лінивого імпорту; ВІДХИЛЕНИЙ `React.lazy` кидає далі
    вгору — тобто збій одного чанка дійшов би до зовнішнього boundary й
    міг знести всю оболонку. А кластер тут невидимий: ціна його падіння
    мусить бути «цей модуль не прогрів кеш», не «застосунок зник».

    `ErrorBoundary` заразом дає stale-bundle recovery: після деплою старий
    таб має старі хеші чанків, і `isChunkLoadError` вмикає одноразовий
    `location.reload()` з cooldown-ом. Тобто найчастіший випадок збою
    лікується сам, а не тихо лишає модуль без кешу.
  */
  return (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>{children}</Suspense>
    </ErrorBoundary>
  );
}

/**
 * App shell wrapper — renders global UI (AppLock, HubChatOverlay,
 * NutritionBootGate) around the child route content. The `HubChatOverlay`
 * provider is owned by `RootLayout` (above this component) so the overlay
 * state is shared with `RootLayout`'s own consumers — see that component's
 * docstring.
 */
/**
 * Ліниво: екран-блокер вікна видалення потрібен рідкісному стану, а
 * `RootLayout` сидить на критичному шляху, стеля якого гейтиться окремо
 * (`size:eager`). Статичний імпорт звідси затягнув би його до першого
 * кадру всім.
 */
const PendingDeletionScreen = lazyImport(
  () => import("../profile/PendingDeletionScreen"),
  "PendingDeletionScreen",
);

/**
 * Ліниво з тієї ж причини: екран потрібен лише під час збою `me`, а в
 * eager-бюджеті кожен кілобайт на рахунку.
 */
const AuthUnavailableScreen = lazyImport(
  () => import("./AuthUnavailableScreen"),
  "AuthUnavailableScreen",
);

function AppShell({ children }: { children: React.ReactNode }) {
  const appLock = useAppLockContext();
  // sec-13/priv-15: під замком дерево маршруту, чат і пошук НЕ рендеряться
  // (а не лише накриті оверлеєм), тож приватних даних немає в DOM для
  // інспектора чи скрінрідера. Boot-кластери, sync і dual-write живуть поза
  // цим гейтом: вони не залежать від видимого UI.
  const privateHidden = isPrivateContentHidden(appLock.state);
  const { open: chatOpen, openChat, closeChat } = useHubChatOverlay();
  const chatOpenRef = useLatestRef(chatOpen);
  const chatWasOpenRef = useRef(false);
  useEffect(() => {
    // Закритий чат не повернеться сам після розблокування (і не відправить
    // заготовлений prefill); історія чату підтягнеться з useChatSessions.
    if (privateHidden) {
      chatWasOpenRef.current = chatOpenRef.current;
      closeChat();
      return;
    }
    // Чат був відкритий з недописаним повідомленням: піднімаємо його назад
    // порожнім (без prefill), HubChat сам відновить чернетку.
    if (chatWasOpenRef.current) {
      chatWasOpenRef.current = false;
      if (peekFormDraft(FORM_DRAFT_IDS.hubChatInput) !== null) openChat();
    }
  }, [privateHidden, closeChat, openChat, chatOpenRef]);
  // Вікно на скасування видалення (рішення 3 спеки
  // docs/work/specs/user-deletion-grace-window.md). Стоїть ПЕРЕД
  // boot-кластерами і контентом: позначений акаунт не має ані писати
  // локально, ані синхронізуватись, бо сервер для нього однаково закритий
  // гейтом `requireSession` (403 `account_pending_deletion`).
  const pendingDeletion = usePendingDeletion();
  const { logout, serverUnavailable, refresh, user, isLoading, status } =
    useAuth();
  useFormDraftLifecycle(user?.id ?? null, privateHidden, isLoading);
  const { pathname, search } = useLocation();
  // Write-through reconcile for `hub_biometrics_v1` ↔ `/api/me/profile`.
  // Self-gating: власний `useQuery` стоїть `enabled: false`, поки сесії
  // немає, тож хук монтується беззастережно — демо- й анонімним сесіям
  // просто нема з чим звірятись на сервері. Модульні boot-кластери нижче
  // тепер тримаються того самого принципу: гейт живе всередині, а не
  // дублюється предикатом зовні (див. коментар над `BootGate`).
  useProfileWriteThroughBoot();
  // Hydrates the synchronous `analyticsConsent` gate from the server as
  // soon as possible after an authenticated boot (CodeRabbit PR #627) —
  // see `useAnalyticsConsentBoot`'s doc comment for the race it closes.
  useAnalyticsConsentBoot();
  // Зводить вибір модулів між акаунтом і пристроєм (аудит 2026-08-05,
  // знахідка B2): без цього той самий акаунт на новому пристрої бачив
  // хаб із дефолтом «усі чотири» замість власного вибору.
  useActiveModulesSync();
  // PR-S13: налаштування вигляду хаба їдуть між пристроями тим самим
  // write-through каналом, що й вибір модулів рядком вище.
  useHubPrefsSync();
  // Пояс пристрою для серверних нагадувань і тихих годин (міграція 168).
  useDeviceTimeZoneSync();

  // Вікно відкрите (403 на `me` вже сказав), а дати в тілі 403 не було:
  // чекаємо `deletion-status`, а не віддаємо застосунок позначеному акаунту.
  // Сервер дату віддає завжди, це лише запобіжник від ривка в застосунок.
  if (
    pendingDeletion.isPending &&
    !pendingDeletion.scheduledPurgeAt &&
    pendingDeletion.isLoading
  ) {
    return null;
  }
  if (pendingDeletion.isPending && pendingDeletion.scheduledPurgeAt) {
    return (
      <Suspense fallback={null}>
        <PendingDeletionScreen
          scheduledPurgeAt={pendingDeletion.scheduledPurgeAt}
          // `logout()` сам питає про незбережені записи; `false` («Залишитись»)
          // нічого не стерло — екран просто лишається.
          onLogout={async () => {
            await logout();
          }}
        />
      </Suspense>
    );
  }

  // Збій `me` на пристрої залогіненого користувача: застосунок не рендеримо
  // взагалі. Банера поверх мало: `useLocalUserId` тут `null` (запис у модулі
  // мовчки губиться), а App Lock шукає PIN не у слоті власника і не вмикається,
  // тож модулі показали б дані з persisted-кешу. Див. `AuthUnavailableScreen`.
  // Офлайн холодний старт сюди не потрапляє: при мережевій помилці `me` і
  // живих запобіжниках AuthContext віддає `authenticated` з id власника
  // (`offlineIdentity`), а маркер вікна видалення веде на екран вище.
  if (serverUnavailable) {
    // Публічні сторінки (юридичні тексти, статус) даних не показують і лишаються
    // доступними, але рендеримо ЛИШЕ саму сторінку. Глобальний UI оболонки
    // тут небезпечний: `HubChatOverlay` відкривається з будь-якого маршруту
    // через Ctrl/Cmd+/ і читає синхронне LS-дзеркало історії чату власника
    // без жодного гейту за auth, а App Lock у цьому стані не вмикається
    // (`user === null` → слот анонімного PIN). Тож без оверлея, boot-кластерів
    // і решти глобального UI дані власника не потрапляють повз App Lock.
    if (isLegalRoutePath(pathname) || pathname === STATUS_PATH) {
      return (
        <>
          <SkipLink />
          {children}
        </>
      );
    }
    return (
      <Suspense fallback={null}>
        <AuthUnavailableScreen onRetry={() => void refresh()} />
      </Suspense>
    );
  }

  // sec-18: сесія завершилась (401 + reload), а на пристрої був акаунт: веди
  // на повторний вхід, а не на анонімний хаб. Дані пристрою не чіпаємо.
  const reloginTarget = sessionExpiredRedirectTarget(status, pathname, search);
  if (reloginTarget) return <RedirectTo to={reloginTarget} />;

  return (
    <>
      {/* Single app-wide skip-link — first focusable on EVERY route
          (hub, modules, and all standalone surfaces via <Outlet/>), so
          keyboard/SR users jump straight to the page's <main id="main">.
          Module/Hub shells no longer render their own (would duplicate). */}
      <SkipLink />
      <AppLockGate
        state={appLock.state}
        onUnlock={appLock.unlock}
        onSavePin={appLock.savePin}
        onVerifyCurrentPin={appLock.verifyCurrentPin}
        onDisablePin={appLock.disablePin}
        onDisableCancel={appLock.cancelDisable}
        onSignOut={appLock.signOut}
        isGuest={appLock.isGuest}
        retryAt={appLock.retryAt}
        onSetupDone={appLock.finishSetup}
        onSetupCancel={() => {
          setFlag("app-lock-enabled", false);
          appLock.finishSetup();
        }}
        // Скасування "change PIN" не повинно чіпати вмикач блокування —
        // стара PIN лишається в сховищі валідною, тож просто закриваємо
        // діалог (audit L-6: раніше обидва режими ділили один хендлер, і
        // скасування зміни PIN тихо гасило захист повністю).
        onChangeCancel={appLock.finishSetup}
      />
      <BootGate>
        <NutritionBootCluster />
      </BootGate>
      <BootGate>
        <FinykBootCluster />
      </BootGate>
      <BootGate>
        <FizrukBootCluster />
      </BootGate>
      <BootGate>
        <RoutineBootCluster />
      </BootGate>
      {!privateHidden && <NpsSurveyGate />}
      <AnalyticsConsentGate />
      {!privateHidden && children}
      {!privateHidden && <HubChatOverlay />}
    </>
  );
}

/**
 * Outer layout route component (initiative 0006 Phase 5).
 *
 * Owns the HubChat overlay state and provides it ABOVE `RootLayoutInner`, so
 * every consumer inside the layout — the `useAppEffects` `openChat` hub-bus
 * listener, `hubShellValue.openAssistantChat`, and the `<HubChatOverlay/>`
 * sheet — shares one state. Previously the provider was created inside
 * `AppShell` (a descendant of these consumers), so they bound to the noop
 * fallback and the assistant FAB / Ctrl+/ shortcut never opened the overlay.
 */
export function RootLayout() {
  const chatOverlay = useHubChatOverlayState();
  return (
    <HubChatOverlayProvider value={chatOverlay}>
      <RootLayoutInner />
    </HubChatOverlayProvider>
  );
}

/**
 * Inner layout body. Runs global effects once, then renders matched child
 * routes via `<Outlet />`. Each child route gets a **different** component,
 * which fixes the React Router 7 location-context propagation bug
 * (mixed-shape match objects when multiple routes resolve to the same
 * `<App />`).
 *
 * Shared state (navigation, UI, PWA actions, auth) is provided via
 * `HubShellContext` so child routes don't need to call these hooks
 * independently.
 */
function RootLayoutInner() {
  const location = useLocation();
  // Гарячі клавіші вимкнені, поки App Lock не в `idle` (checking / locked /
  // setup / change): дерево під замком змонтоване, тож Ctrl+K тощо
  // відкривали б пошук і діалоги з даними поверх екрана PIN (sec-13).
  const appLock = useAppLockContext();
  const shortcutsDisabled = appLock.state !== "idle";
  const browserLocation = useBrowserLocation(location);
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(browserLocation.search);

  // Navigation FSM — determines activeModule from URL.
  // Destructure the individually-stable members up-front: `useHubNavigation`
  // returns a fresh object literal each render, so depending on `navigation`
  // wholesale would invalidate the memoized callbacks below every render
  // (and re-register the keyboard-shortcut listeners). The members are the
  // correct, stable dependency set — `goToHub`/`openModule`/`goToModuleSettings`
  // are `useCallback`-wrapped and `activeModule` is primitive state.
  const navigation = useHubNavigation();
  const {
    activeModule,
    openModule,
    goToHub,
    goBackOrHub,
    goToModuleSettings,
    moduleAnimClass,
    hubPending,
  } = navigation;

  // Hub UI state (search, hub view tab)
  const ui = useHubUIState();

  // PWA shortcut actions (from URL or the current tab's pending state)
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const { pwaAction, setPwaAction, clearPwaAction, validActions } =
    usePwaActions(searchParams);

  // Global side effects
  useTheme();
  useActivationV2Boot();
  // Скидання pinch-zoom після нативної шторки камери переїхало звідси до
  // самих полів вибору фото (`PhotoAnalyzeCard`, `PersonalInfoSection`):
  // глобальний слухач розтискав сторінку на КОЖНОМУ поверненні в
  // застосунок, включно зі свідомим зумом користувача. Механіка WebKit і
  // причина ARM-моделі — у докстрінгу `useResetPinchZoomAfterCameraCapture`.

  // Keep the tab title pinned per route on every navigation. The static
  // <title> in index.html is set once at load; some sub-routes (e.g.
  // /nutrition/log) were observed dropping it, so the browser fell back to
  // showing the raw URL. `titleForPath` resolves a route-specific title
  // (`/status`, `/chat`) and falls back to the generic app name for every
  // other route — module shells, the hub home, and the 404.
  useEffect(() => {
    const nextTitle = titleForPath(location.pathname);
    if (document.title !== nextTitle) {
      document.title = nextTitle;
    }
  }, [location.pathname]);

  // Registers the `?` hotkey for keyboard shortcuts modal (side-effect only).
  useKeyboardShortcutsModal();
  const { openChat: openAssistantChat } = useHubChatOverlay();
  const { canInstall, install, dismiss } = usePwaInstall();
  const { updateAvailable, applyUpdate } = useSWUpdate();
  const { user, isLoading: authLoading } = useAuth();
  // rel-12: «Скинути файли застосунку» знімає реєстрацію SW, а з нею і push-підписку.
  useRestoreWebPush(user?.id);

  // App-level effects (idle prefetch, SW messages, hub bus, etc.)
  // Оболонка лишається на місці навмисно: навігація і шапка мають працювати,
  // щоб людина дійшла до аркуша «Синхронізація» й побачила, що сталось.
  const dbBusyElsewhere = useDbIsBusyElsewhere();

  useAppEffects({
    user,
    authLoading,
    ui,
    openModule,
    navigate,
    setPwaAction,
    validActions,
  });

  // Auth callback — `useOpenSignIn()` — єдина точка входу (A1, аудит
  // 2026-09-11 хвиля 2): решта поверхонь (Overview, PhotoStep,
  // FinykScanEntryPoints через `onOpenAuth`) ходять через той самий хук.
  const openAuth = useOpenSignIn();

  // Keyboard shortcuts (work on all routes — hub + modules)
  const { openSearch: openHubSearchUI } = ui;
  const openSearchFromShortcut = useCallback(
    (query: string = "") => {
      if (activeModule) {
        goToHub();
        requestAnimationFrame(() => openHubSearchUI(query));
        return;
      }
      openHubSearchUI(query);
    },
    [activeModule, goToHub, openHubSearchUI],
  );

  // Палітра команд просить відкрити пошук хаба з готовим запитом через
  // подієвий канал (`openHubSearch`), бо сама живе у shared і про стан хаба
  // не знає. Слухач тут, а не в `useAppEffects`, бо робить рівно те, що й
  // `Cmd+K` без палітри — з модуля спершу повертає на хаб.
  useEffect(() => {
    const onOpenSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<HubOpenSearchDetail>).detail;
      openSearchFromShortcut(detail?.query ?? "");
    };
    window.addEventListener(HUB_OPEN_SEARCH_EVENT, onOpenSearch);
    return () =>
      window.removeEventListener(HUB_OPEN_SEARCH_EVENT, onOpenSearch);
  }, [openSearchFromShortcut]);

  const handleNavigateChord = useCallback(
    (target: import("../hooks/useHubKeyboardShortcuts").NavChordTarget) => {
      if (target === "hub") {
        goToHub();
      } else {
        openModule(target);
      }
    },
    [goToHub, openModule],
  );

  // AI-CONTEXT: `Cmd+K` має рівно одного власника — цей хук (рішення
  // власника 2026-09-16, варіант A). До того `useCommandPaletteHotkey` вішав
  // другий слухач на `window`, і з увімкненим `hub_command_palette` одна
  // клавіша відкривала і пошук хаба, і палітру. Тепер прапорець лише
  // перемикає, ЩО відкривається; пошук хаба з увімкненою палітрою — один із
  // її режимів (команда «Глобальний пошук» + рядок «Шукати „…“»).
  const paletteEnabled = useFlag("hub_command_palette");
  const palette = useCommandPaletteControls();
  const { open: openPalette } = palette;
  const handleOpenSearchShortcut = useCallback(() => {
    if (paletteEnabled) {
      openPalette();
      return;
    }
    openSearchFromShortcut();
  }, [paletteEnabled, openPalette, openSearchFromShortcut]);

  // `N` — «створити» в поточному контексті: первинна дія модуля через той
  // самий PWA-інтент, що й FAB / чекліст / PWA-ярлик; на хабі — пошук із
  // порожнім запитом, який і є швидким додаванням (чотири дії зверху).
  // Поверх відкритого діалогу не спрацьовує: другий аркуш поверх першого
  // ніхто не просив.
  const modalOpen = useModalDialogOpen();
  const handleCreateShortcut = useCallback(() => {
    if (modalOpen) return;
    if (activeModule) {
      openHubModuleWithAction(
        activeModule,
        MODULE_PRIMARY_ACTION[activeModule].action,
      );
      return;
    }
    openHubSearchUI("");
  }, [activeModule, modalOpen, openHubSearchUI]);

  // `Cmd+Z` — «Повернути» з наймолодшого видимого undo-тоста. Стеку немає
  // навмисно: вікно скасування у продукті і є тост (5 с, поки видно), і
  // клавіша лише повторює його кнопку. Нічого скасовувати — повертаємо
  // false, і браузер робить свій undo (у полях вводу ми сюди не доходимо).
  const { toasts, dismiss: dismissToast } = useToast();
  const handleUndoShortcut = useCallback((): boolean => {
    const target = [...toasts]
      .reverse()
      .find((t) => !t.leaving && t.action?.kind === "undo");
    if (!target?.action) return false;
    try {
      target.action.onClick();
    } finally {
      dismissToast(target.id);
    }
    return true;
  }, [toasts, dismissToast]);

  useHubKeyboardShortcuts({
    onOpenSearch: handleOpenSearchShortcut,
    onOpenShortcuts: () => setShortcutsOpen(true),
    onOpenAssistant: openAssistantChat,
    assistantPageActive: location.pathname === "/chat",
    onNavigate: handleNavigateChord,
    onCreate: handleCreateShortcut,
    onUndo: handleUndoShortcut,
    disabled: shortcutsDisabled,
  });

  useDemoCommands({ openSearch: openSearchFromShortcut });

  // Build the context value for child routes
  const hubShellValue: HubShellValue = {
    activeModule,
    openModule,
    goToHub,
    goBackOrHub,
    goToModuleSettings,
    moduleAnimClass,
    hubPending,
    ui,
    pwaAction,
    clearPwaAction,
    user,
    authLoading,
    shortcutsOpen,
    onCloseShortcuts: closeShortcuts,
    canInstall,
    onInstall: install,
    onDismissInstall: dismiss,
    updateAvailable,
    onApplyUpdate: applyUpdate,
    openAssistantChat,
    onOpenAuth: openAuth,
  };

  return (
    <HubShellProvider value={hubShellValue}>
      <AppShell>{dbBusyElsewhere ? <DbBusyScreen /> : <Outlet />}</AppShell>
    </HubShellProvider>
  );
}
