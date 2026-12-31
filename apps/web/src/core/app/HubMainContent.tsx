import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { readProfileSectionHash } from "../profile/profileSectionNavigation";
import { useQueryClient } from "@tanstack/react-query";
import { getWeekKey, type User } from "@sergeant/shared";
import { SuspenseWithMinDelay } from "@shared/components/ui/SuspenseWithMinDelay";
import { ErrorBoundary } from "../ErrorBoundary";
import { HubDashboard } from "../hub/HubDashboard";
import { lazyImport } from "../lib/lazyImport";
import {
  beginHubTabSwitch,
  endHubTabSwitch,
  type TrackedHubTab,
} from "../lib/hubPerf";
import type { OpenModuleOptions } from "../hooks/useHubNavigation";
import type { HubView } from "../hooks/useHubUIState";
import { PullToRefresh } from "@shared/components/ui/PullToRefresh";
import { usePullRefreshErrorToast } from "@shared/hooks/usePullRefreshErrorToast";
import { useCloudPullPending } from "@shared/hooks/useCloudPullPending";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";
import { PageLoader } from "./PageLoader";
import { coachKeys, digestKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { messages } from "@shared/i18n/uk";
import { LocalOnlyDataBanner } from "../durability/LocalOnlyDataBanner";
import { HubBannerBudgetProvider } from "../hub/bannerBudget";

/**
 * Mounts only after the parent Suspense boundary resolves. Inside a
 * `useEffect` we defer through two `requestAnimationFrame` ticks so
 * the browser has had a chance to commit + paint the actual panel
 * content — the resulting `ttiMs` reflects post-paint reachability,
 * not just commit time. See [Initiative 0017](../../../docs/initiatives/0017-hub-tabs-mount-perf.md).
 */
function TabReadyProbe({ tab }: { tab: TrackedHubTab }) {
  useEffect(() => {
    let innerHandle: number | null = null;
    const outerHandle = requestAnimationFrame(() => {
      innerHandle = requestAnimationFrame(() => {
        endHubTabSwitch(tab);
      });
    });
    return () => {
      cancelAnimationFrame(outerHandle);
      if (innerHandle !== null) cancelAnimationFrame(innerHandle);
    };
  }, [tab]);
  return null;
}

// Profile/Reports/Settings code-split out of the main hub bundle. Static
// imports defeat `useRoutePrefetch.prefetchPage("profile")` (Vite warns
// `INEFFECTIVE_DYNAMIC_IMPORT` and bakes the page into the eager chunk
// anyway) and inflate the synchronous shell — see
// `docs/audits/2026-05-07-full-app-regression-ux-audit.md` item 9.
// `HubDashboard` stays eager because it's the default view shown on
// first paint; the other three are only mounted after a tab change
// inside the same hub route. Profile's import path matches
// `useRoutePrefetch.ts:52` verbatim so Rollup dedupes onto a single
// chunk.
const ProfilePage = lazyImport(
  () => import("../profile/ProfilePage"),
  "ProfilePage",
);
const LinkedWeeklyDigest = lazyImport(
  () => import("../insights/LinkedWeeklyDigest"),
  "LinkedWeeklyDigest",
);

function reportWeek(search: string) {
  const week = new URLSearchParams(search).get("digestWeek");
  if (!week || !/^\d{4}-\d{2}-\d{2}$/.test(week) || week >= getWeekKey())
    return null;
  const date = new Date(week + "T12:00:00");
  return Number.isFinite(date.getTime()) && getWeekKey(date) === week
    ? week
    : null;
}

const HubReports = lazyImport(() => import("../hub/HubReports"), "HubReports");
const HubSettingsPage = lazyImport(
  () => import("../hub/HubSettingsPage"),
  "HubSettingsPage",
);

interface HubSectionFallbackProps {
  resetError: () => void;
}

// Дешевий inline-fallback для секцій хаба: повідомляємо про збій і
// даємо кнопку `reset`, щоб спробувати перемонтувати секцію без
// перезавантаження вкладки. Шапка/таби лишаються робочими, бо
// ErrorBoundary стоїть навколо окремого view, а не навколо `<main>`.
function HubSectionFallback({ resetError }: HubSectionFallbackProps) {
  return (
    <div className="px-1 py-6 text-center">
      <p className="text-style-body text-muted mb-3">
        Не вдалося показати цю секцію. Натисни «Спробувати ще раз».
      </p>
      <button
        type="button"
        onClick={resetError}
        className="px-4 py-2 rounded-lg bg-panel border border-line text-text text-style-label hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
      >
        Спробувати ще раз
      </button>
    </div>
  );
}

export interface HubMainContentProps {
  onOpenModule: (
    id: string | null | undefined,
    opts?: OpenModuleOptions,
  ) => void;
  hubView: HubView;
  user: User | null;
  onShowAuth: () => void;
}

export const HubMainContent = memo(function HubMainContent({
  onOpenModule,
  hubView,
  user,
  onShowAuth,
}: HubMainContentProps) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const digestWeek = reportWeek(location.search);

  // Per-tab scroll persistence. Кожна hub-вкладка запамʼятовує свою
  // позицію скролу; при поверненні на вкладку її прокрутку відновлюємо
  // замість жорсткого скидання на верх (UX-пропозиція 2026-07: юзер, що
  // заходить у хаб десятки разів на день, повертається туди, де був).
  //
  // Скрол читаємо/пишемо на внутрішньому контейнері `PullToRefresh`
  // (реальний скролер) — `window.scrollTo` тут не працює, бо `#root`
  // володіє точною висотою viewport-а, а `HubHomeView` — `overflow-hidden`.
  // На iOS Safari / Capacitor виклик document-скролу тригерив visual-
  // viewport jump, що зіштовхував bottom-nav (user feedback 2026-05-13),
  // тому лишаємось строго на контейнері.
  const scrollElRef = useRef<HTMLDivElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(
    null,
  );
  const prevHubViewRef = useRef<HubView | null>(null);
  // Позиції скролу по кожній вкладці (best-effort, тримаємо в памʼяті на
  // час маунту хаба — не персистимо у storage, щоб холодний старт завжди
  // відкривав дашборд згори).
  const scrollPositionsRef = useRef<Map<HubView, number>>(new Map());
  // «Жива» вкладка для scroll-listener-а: він пише позицію саме тієї
  // вкладки, що зараз на екрані, а не тієї, на яку ми щойно перемкнулись.
  const liveViewRef = useRef<HubView>(hubView);
  const handleScrollElement = useCallback((el: HTMLDivElement | null) => {
    scrollElRef.current = el;
    setScrollElement(el);
  }, []);

  // Безперервно фіксуємо позицію активної вкладки — так до моменту
  // перемикання ми вже маємо збережений `scrollTop` вихідної вкладки.
  useEffect(() => {
    const el = scrollElement;
    if (!el) return;
    const onScroll = () => {
      scrollPositionsRef.current.set(liveViewRef.current, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollElement]);

  useEffect(() => {
    liveViewRef.current = hubView;
    if (prevHubViewRef.current !== null && prevHubViewRef.current !== hubView) {
      // Явний підрозділ Профілю сам розгортає й показує ціль. Відновлення
      // старої позиції вкладки не має перебивати цей перехід.
      if (hubView === "profile" && readProfileSectionHash(location.hash)) {
        prevHubViewRef.current = hubView;
        return undefined;
      }
      const el = scrollElRef.current;
      const saved = scrollPositionsRef.current.get(hubView) ?? 0;
      // Відкладаємо на два rAF, щоб контент нової вкладки встиг
      // змонтуватись/спейнтитись і мав достатню висоту для відновлення
      // (дашборд — eager; reports/profile/settings — lazy через Suspense,
      // де відновлення лишається best-effort до появи контенту).
      const outer = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // Миттєве відновлення (не «smooth»): вкладка має відчуватись
          // так, ніби вона лишалась на цій позиції, а не доскролюватись
          // на очах. `top: 0` для першого відкриття вкладки теж має бути
          // без анімації.
          el?.scrollTo({ top: saved, behavior: "auto" });
        });
      });
      prevHubViewRef.current = hubView;
      return () => cancelAnimationFrame(outer);
    }
    prevHubViewRef.current = hubView;
    return undefined;
  }, [hubView, location.hash]);

  // Initiative 0017 Sprint 0 — RUM baseline for hub tab switches.
  useEffect(() => {
    if (
      hubView === "reports" ||
      hubView === "settings" ||
      hubView === "profile"
    ) {
      beginHubTabSwitch(hubView);
    }
  }, [hubView]);

  // Жест на хабі оновлює серверні картки (коуч, дайджест, хаб) І тягне
  // хмарний пул, як жест у кожному модулі: хаб зводить дані модулів, тож
  // «чи доїхало з телефона» людина перевіряє саме тут (PR-H3). До
  // 2026-11-18 хаб пулу не просив, а `invalidateQueries` не відхиляється
  // ніколи, тож жест завжди виглядав успішним. Провал пулу перекидається
  // в `onError` — тост із «Повторити» (PR-X3, хвиля 8).
  const handleRefresh = useCallback(async () => {
    const [cloud] = await Promise.allSettled([
      requestCloudPull(2500),
      queryClient.invalidateQueries({ queryKey: coachKeys.all }),
      queryClient.invalidateQueries({ queryKey: digestKeys.all }),
      queryClient.invalidateQueries({ queryKey: hubKeys.all }),
    ]);
    if (cloud.status === "rejected") throw cloud.reason;
  }, [queryClient]);
  const handleRefreshError = usePullRefreshErrorToast(handleRefresh);
  const cloudPullPending = useCloudPullPending();

  return (
    <>
      <PullToRefresh
        as="main"
        id="main"
        tabIndex={-1}
        className="max-w-lg md:max-w-2xl lg:max-w-3xl mx-auto w-full rounded-panel focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-inset"
        contentClassName="px-5 pb-28"
        onRefresh={handleRefresh}
        onError={handleRefreshError}
        enabled={!cloudPullPending}
        onScrollElement={handleScrollElement}
        variant="default"
      >
        {hubView === "dashboard" && (
          <ErrorBoundary key="dashboard" fallback={HubSectionFallback}>
            <div
              id="hub-panel-dashboard"
              role="tabpanel"
              aria-labelledby="hub-tab-dashboard"
              className="flex flex-col gap-5 pt-2"
            >
              <h1 className="sr-only">{messages.nav.dashboard}</h1>
              {/* Канон finyk §6.2 — durability. Банер жив лише всередині
                  finyk/Overview, тож відвідувач, який працює в routine,
                  nutrition чи fizruk, не дізнавався, що його дані існують
                  в одному екземплярі на цьому пристрої. Хаб — спільний
                  дах усіх модулів, тож попередження належить сюди.
                  Показуватись чи ні, вирішує сам банер (той самий предикат
                  `isSyncableUserId`, що вимикає запис в outbox), тому гейта
                  на `user` тут немає. До першого запису теж видно: це єдиний
                  вхід в акаунт із Головної (рішення власника 2026-12-22).
                  Стоїть ПІСЛЯ дашборда: першим, над модулями й «Зараз»,
                  банер читався як загроза втрати даних замість наступного
                  кроку (критика екранів 2026-09-23). */}
              {/* Стеля на кількість підказок одночасно — див.
                  `bannerBudget.tsx` (анти-слоп аудит 2026-09-01, F3). */}
              <HubBannerBudgetProvider>
                {digestWeek && user ? (
                  <SuspenseWithMinDelay
                    fallback={<PageLoader variant="section" />}
                  >
                    <LinkedWeeklyDigest
                      key={user.id + ":" + digestWeek}
                      weekKey={digestWeek}
                    />
                  </SuspenseWithMinDelay>
                ) : (
                  <HubDashboard onOpenModule={onOpenModule} user={user} />
                )}
                <LocalOnlyDataBanner onSignIn={onShowAuth} />
              </HubBannerBudgetProvider>
            </div>
          </ErrorBoundary>
        )}

        {hubView === "reports" && (
          <ErrorBoundary key="reports" fallback={HubSectionFallback}>
            <div
              id="hub-panel-reports"
              role="tabpanel"
              aria-labelledby="hub-tab-reports"
              className="pt-2"
            >
              <h1 className="sr-only">{messages.nav.reports}</h1>
              <SuspenseWithMinDelay fallback={<PageLoader variant="section" />}>
                <HubReports />
                <TabReadyProbe tab="reports" />
              </SuspenseWithMinDelay>
            </div>
          </ErrorBoundary>
        )}

        {hubView === "profile" && (
          <ErrorBoundary key="profile" fallback={HubSectionFallback}>
            <div
              id="hub-panel-profile"
              role="tabpanel"
              aria-labelledby="hub-tab-profile"
              // Без `pt-2` — на відміну від dashboard/reports вище (V-10,
              // аудит Профілю/Налаштувань 2026-08-08). Рішення власника —
              // звести Профіль до сітки Налаштувань, а панель Налаштувань
              // теж не має тут відступу: його оголошує сама сторінка
              // (`pt-3` у корені `HubSettingsPage`), і `ProfilePage` тепер
              // повторює ту саму форму. Лишити `pt-2` означало б 20px
              // згори проти 12px у сусідній вкладці — рівно та розбіжність
              // сусідніх вкладок одного хаба, яку V-10 і фіксує, просто
              // переїхала б на рівень вище.
            >
              <SuspenseWithMinDelay fallback={<PageLoader variant="section" />}>
                <ProfilePage scrollContainer={scrollElement} />
                <TabReadyProbe tab="profile" />
              </SuspenseWithMinDelay>
            </div>
          </ErrorBoundary>
        )}

        {hubView === "settings" && (
          <ErrorBoundary key="settings" fallback={HubSectionFallback}>
            <div
              id="hub-panel-settings"
              role="tabpanel"
              aria-labelledby="hub-tab-settings"
            >
              <SuspenseWithMinDelay fallback={<PageLoader variant="section" />}>
                <HubSettingsPage scrollContainer={scrollElement} />
                <TabReadyProbe tab="settings" />
              </SuspenseWithMinDelay>
            </div>
          </ErrorBoundary>
        )}
      </PullToRefresh>
    </>
  );
});
