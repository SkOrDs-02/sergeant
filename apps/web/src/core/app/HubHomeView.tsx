import { Suspense, useCallback, useState } from "react";
import { VisibleWorkoutContext } from "../hub/now/VisibleWorkoutContext";
import { type User } from "@sergeant/shared";
import { MeshBackground } from "@shared/components/layout/MeshBackground";
import { ActiveWorkoutBanner } from "./ActiveWorkoutBanner";
import { HubBottomNav } from "./HubBottomNav";
import { HubHeader } from "./HubHeader";
import { type HubNotification } from "./NotificationBell";
import { HubMainContent } from "./HubMainContent";
import { HubModals } from "./HubModals";
import { OfflineBanner } from "./OfflineBanner";
import { useIosInstallHint } from "./useIosInstallHint";
import { hasAnyRealEntry } from "../onboarding/firstRealEntry";
import { isFirstRealEntryDone } from "../onboarding/vibePicks";
import { lazyImport } from "../lib/lazyImport";
import { MemoryOnlyStorageBanner } from "../durability/MemoryOnlyStorageBanner";
import { ManualPremiumNotice } from "../billing/ManualPremiumNotice";
import type { HubNavigation } from "../hooks/useHubNavigation";
import type { HubUIState } from "../hooks/useHubUIState";

// The shortcuts modal body is heavy (portal + focus-trap + key grid) and
// only renders on the `?` hotkey, so it ships as its own chunk and loads
// on first open instead of inflating the entry bundle (initiative 0017).
const KeyboardShortcutsModal = lazyImport(
  () => import("@shared/components/ui/KeyboardShortcutsModalUI"),
  "KeyboardShortcutsModal",
);

export interface HubHomeViewProps {
  ui: HubUIState;
  user: User | null;
  onOpenAuth: () => void;
  canInstall: boolean;
  onInstall: () => Promise<void>;
  onDismissInstall: () => void;
  updateAvailable: boolean;
  onApplyUpdate: () => void;
  openModule: HubNavigation["openModule"];
  shortcutsOpen: boolean;
  onCloseShortcuts: () => void;
}

// «No active module» landing surface. Renders the hub header, main
// dashboard/reports/profile content, bottom nav, install / iOS / SW
// banners, the active-workout shortcut, and modal overlays. Computes
// the FTUX-session gate locally so AppInner stays a thin composition
// shell.
export function HubHomeView(props: HubHomeViewProps) {
  const {
    ui,
    user,
    onOpenAuth,
    canInstall,
    onInstall,
    onDismissInstall,
    updateAvailable,
    onApplyUpdate,
    openModule,
    shortcutsOpen,
    onCloseShortcuts,
  } = props;

  // Базова лінія перед віссю дії хабу (P3): `MODULE_OPENED` стріляє в
  // самому `openModule`, а джерело їде опцією. Прямий проп із головної
  // (плитка, secondary-лінк hero, картка результату FTUX) — `hub_dashboard`;
  // саму плитку всередині нього видно окремо по `HUB_MODULE_TILE_CLICKED`.
  // Пошук через модалку — `search`. Решта входів іде шиною і несе джерело
  // в деталях події.
  const openFromDashboard = useCallback<HubNavigation["openModule"]>(
    (id, opts) => openModule(id, { ...opts, source: "hub_dashboard" }),
    [openModule],
  );
  const openFromSearch = useCallback<HubNavigation["openModule"]>(
    (id, opts) => openModule(id, { ...opts, source: "search" }),
    [openModule],
  );

  // FTUX session = the window between the splash and the user's first
  // real (non-demo) entry. During this window we intentionally
  // suppress PWA install / iOS install / SW update banners and other
  // noisy chrome so the one signal on screen is the FirstActionRow.
  // The update banner comes back the moment a real entry is logged.
  // Important: after the onboarding route is finished, the hub must still
  // allow the user to sign in. Otherwise they can land on the dashboard
  // (no entries yet) with no discoverable auth entry point.
  const hasFirstRealEntry = hasAnyRealEntry();
  const [visibleWorkout, setVisibleWorkout] = useState<string | null>(null);
  const inFtuxSession = !hasFirstRealEntry && !isFirstRealEntryDone();

  // C · Контроль (home redesign 2026-06): system chrome banners (SW update,
  // PWA install) move out of the content flow into the header bell. Suppressed
  // during the FTUX session like the old inline banners were, so the first
  // signal stays the FirstAction CTA. iOS-install + Trial keep their inline
  // banners (bespoke UX).
  const notifications: HubNotification[] = [];
  if (!inFtuxSession && updateAvailable) {
    notifications.push({
      id: "sw-update",
      icon: "refresh-cw",
      title: "Доступна нова версія",
      actionLabel: "Оновити",
      onAction: onApplyUpdate,
    });
  }
  // О-1 (а): Safari на iPhone не має `beforeinstallprompt`, тож замість
  // рядка «Встановити» з другої сесії тут інструкція «Поділитися → На
  // початковий екран» (спека ios-install-hint-after-two-sessions.md).
  const iosInstallHint = useIosInstallHint(!inFtuxSession);
  if (iosInstallHint.notification) {
    notifications.push(iosInstallHint.notification);
  }
  if (!inFtuxSession && canInstall) {
    notifications.push({
      id: "pwa-install",
      icon: "download",
      title: "Встановити застосунок",
      description: "Офлайн · пуш-нагадування · ярлик на екрані",
      actionLabel: "Встановити",
      onAction: () => {
        void onInstall();
      },
      onDismiss: onDismissInstall,
    });
  }

  return (
    // Sergeant v2 redesign (2026-05, PR-5) — wraps the hub shell in
    // <MeshBackground> so the mesh-gradient surface (`.bg-mesh` utility
    // from theme.css) renders behind all hub content. `h-dvh flex flex-col
    // overflow-hidden` is baked into MeshBackground; the remaining
    // `safe-area-pt` slots through as className. The full-height shell must
    // not carry ``: its translateY keyframe creates document-level
    // overflow on iOS and moves bottom-edge hit targets during the gesture.
    // Sergeant v2 redesign Phase 1 (T6 synergy) — exposes
    // `--bottom-nav-height` so portaled <Sheet>s resolve their
    // `var(--bottom-nav-height, 0px)` calc against the nav's real box
    // instead of 0px. Closes M4 + M6 (Sheet positioning on hub). The
    // `bottom-nav-height-var` utility (styles/utilities.css) tracks the
    // actual occupied height — inner track + `bottom-nav-shell`'s border
    // and top padding — including the coarse-pointer 64px track, so it
    // stays in sync with HubBottomNav.tsx instead of guessing here.
    <MeshBackground className="safe-area-pt bottom-nav-height-var">
      <OfflineBanner />

      <HubHeader
        onOpenSearch={() => ui.setSearchOpen(true)}
        notifications={notifications}
        activeTab={ui.hubView}
      />

      {/* Та сама колонка, що в HubHeader і HubMainContent. */}
      <MemoryOnlyStorageBanner className="mx-auto mb-3 w-full max-w-lg px-5 md:max-w-2xl lg:max-w-3xl" />

      {/* Ручний Premium (спека manual-premium-request.md): рядок після видачі
          і попередження перед кінцем; без гранту не рендерить нічого. */}
      <ManualPremiumNotice />

      <VisibleWorkoutContext.Provider value={visibleWorkout}>
        <HubMainContent
          onOpenModule={openFromDashboard}
          hubView={ui.hubView}
          user={user}
          onShowAuth={onOpenAuth}
        />
      </VisibleWorkoutContext.Provider>

      <HubBottomNav
        aboveNav={
          <ActiveWorkoutBanner
            hidden={inFtuxSession}
            onVisibleChange={setVisibleWorkout}
          />
        }
        hubView={ui.hubView}
        onChange={ui.setHubView}
        // UX-feedback 2026-05-08: «Звіти» була прихована до першого
        // реального запису (щоб не показувати порожній екран). Юзери
        // не розуміли, куди зник tab («куди зникла сторінка звіти?»),
        // тому показуємо tab завжди — `HubReports` сам рендерить
        // «Немає даних» empty-state до першого запису.
        showReports
        showProfile={!!user}
        onShowAuth={!user ? onOpenAuth : undefined}
      />

      <HubModals
        searchOpen={ui.searchOpen}
        searchQuery={ui.searchQuery}
        onCloseSearch={ui.closeSearch}
        onCloseSearchAfterNavigation={ui.closeSearchAfterNavigation}
        onOpenModule={openFromSearch}
      />
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal
            open={shortcutsOpen}
            onClose={onCloseShortcuts}
          />
        </Suspense>
      )}

      {/* The global AI-assistant entry now lives in <HubHeader> (top-bar,
          brand-tinted sparkle) so it is present on every hub tab and does
          not depend on the dashboard-only FTUX gate. The previous
          dashboard FAB duplicated that entry and was invisible on the
          empty home + reports/profile tabs — user report 2026-07-03. */}
    </MeshBackground>
  );
}
