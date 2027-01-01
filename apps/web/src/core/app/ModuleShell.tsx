import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BottomNavRow } from "@shared/components/layout/bottomNavRow";
import { useModuleNoticeSlot } from "@shared/components/layout/moduleNoticeSlot";
import { cn } from "@shared/lib/ui/cn";
import { lazyImport } from "../../core/lib/lazyImport";
import { ActiveWorkoutBanner } from "../../core/app/ActiveWorkoutBanner";
import { HubModals } from "../../core/app/HubModals";
import { HubPendingSkeleton } from "../../core/app/HubPendingSkeleton";
import { OfflineBanner } from "../../core/app/OfflineBanner";
import { MemoryOnlyStorageBanner } from "../durability/MemoryOnlyStorageBanner";
import { StorageDegradedBanner } from "../durability/StorageDegradedBanner";
import ModuleErrorBoundary from "../../core/ModuleErrorBoundary";
import { useModuleRouteLoader } from "../../core/lib/useModuleRouteLoader";
import { useHubShell } from "../../core/app/HubShellContext";
import type { HubModuleId } from "../../core/hooks/useHubNavigation";

// Lazy shortcuts modal — same rationale as ActiveModuleView (initiative 0017).
const KeyboardShortcutsModalLazy = lazyImport(
  () => import("@shared/components/ui/KeyboardShortcutsModalUI"),
  "KeyboardShortcutsModal",
);

/**
 * Shared module UI shell — rendered by per-module route entries.
 *
 * Initiative 0006 Phase 5: each module is now a separate router child
 * with its own component, fixing the React Router 7 location-context
 * bug. The shared UI (skip-link, offline banner, workout CTA, modals)
 * lives here so it's not duplicated across module route files.
 *
 * Replaces the per-module rendering path in `ActiveModuleView`.
 */
export function ModuleShell({
  moduleId,
  children,
}: {
  moduleId: HubModuleId;
  children: ReactNode;
}) {
  const {
    goToHub,
    openModule,
    moduleAnimClass,
    hubPending,
    ui,
    shortcutsOpen,
    onCloseShortcuts,
  } = useHubShell();

  // Route-loader: warm the React Query cache for this module before
  // the lazy chunk finishes loading (initiative 0006 Phase 5).
  useModuleRouteLoader(moduleId);

  // Routine renders its own `<main id="routine-main">` internally,
  // so we use `<div>` here to avoid a double-`<main>` violation.
  const Tag = moduleId === "routine" ? "div" : "main";

  // Банери сховища стоять під шапкою модуля, а не над нею: над шапкою вони
  // лягали під статус-бар iOS (moduleNoticeSlot.ts). Без шапки (лоадер,
  // екран помилки) лишаються на старому місці.
  const noticeSlot = useModuleNoticeSlot();

  // Поки хаб рендериться під скелетом, модуль не приймає ні тапів, ні
  // фокуса з клавіатури. Атрибут ставиться вручну: React 18 не знає `inert`.
  const mainRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || !hubPending) return undefined;
    el.setAttribute("inert", "");
    return () => el.removeAttribute("inert");
  }, [hubPending]);
  const storageNotices = (
    <>
      <MemoryOnlyStorageBanner />
      <StorageDegradedBanner />
    </>
  );

  return (
    <div className="h-dvh flex flex-col bg-bg text-text overflow-hidden">
      <OfflineBanner />
      {noticeSlot ? createPortal(storageNotices, noticeSlot) : storageNotices}
      <Tag
        id="main"
        tabIndex={-1}
        ref={mainRef}
        className={cn(moduleAnimClass, "h-full flex flex-col outline-none")}
      >
        <ModuleErrorBoundary moduleId={moduleId} onBackToHub={goToHub}>
          <BottomNavRow.Provider
            value={moduleId === "fizruk" ? null : <ActiveWorkoutBanner />}
          >
            {children}
          </BottomNavRow.Provider>
        </ModuleErrorBoundary>
      </Tag>
      <HubModals
        searchOpen={ui.searchOpen}
        searchQuery={ui.searchQuery}
        onCloseSearch={ui.closeSearch}
        onCloseSearchAfterNavigation={ui.closeSearchAfterNavigation}
        onOpenModule={openModule}
      />
      {/* Тап «на хаб» прийнято, хаб рендериться у фоні: показуємо його
          скелет одразу, а не лишаємо модуль без реакції. Шар перекриває й
          тапи, щоб вони не діяли на модуль, який уже покидаємо. */}
      {hubPending && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-bg"
          data-testid="hub-pending"
        >
          <HubPendingSkeleton />
        </div>
      )}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModalLazy
            open={shortcutsOpen}
            onClose={onCloseShortcuts}
          />
        </Suspense>
      )}
    </div>
  );
}
