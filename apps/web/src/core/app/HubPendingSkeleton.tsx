/**
 * Last validated: 2026-12-16
 * Status: Active
 */
import { coreMessages as messages } from "@shared/i18n/uk.core";
import { SKELETON_FILL } from "@shared/components/ui/Skeleton";

/**
 * Скелет хаба: на час переходу «модуль → хаб» (`hubPending` у
 * `useHubNavigation`) і на холодному старті хаба (`HubPage`, поки
 * сховище й сесія не готові). Шапка, три картки й нижній навбар хаба
 * (чотири вкладки, як у `HubBottomNav`: Головна, Зв'язки, Профіль, Опції).
 *
 * Блоки фарбуються `SKELETON_FILL` (`--c-line`), а не `bg-panelHi`: у
 * redesign v3 `--c-panel-hi` це #ffffff на сторінці #fbfbfa, і такий скелет
 * на телефоні читався як білий екран (фідбек власника 2026-12-16).
 *
 * Один `animate-pulse` на контейнері, як у `PageLoader` (бюджет анімацій).
 */
const BLOCK = `rounded-panel ${SKELETON_FILL}`;
const MARK = `rounded-mark ${SKELETON_FILL}`;

export function HubPendingSkeleton() {
  return (
    <div
      className="flex flex-1 flex-col safe-area-pt motion-safe:animate-pulse"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={messages.loaders.pageLoading}
    >
      <div className="flex flex-1 flex-col gap-3 overflow-hidden px-4 pt-4">
        <div className="flex items-center justify-between py-1">
          <div className="space-y-2">
            <div className={`${BLOCK} h-7 w-40`} />
            <div className={`${BLOCK} h-3.5 w-56`} />
          </div>
          <div className="flex gap-2">
            <div className={`h-6 w-6 ${MARK}`} />
            <div className={`h-6 w-6 ${MARK}`} />
          </div>
        </div>
        <div className={`${BLOCK} h-36 w-full`} />
        <div className={`${BLOCK} h-24 w-full`} />
        <div className={`${BLOCK} h-24 w-full`} />
      </div>
      <div className="bottom-nav-shell">
        <div className="grid min-h-[60px] grid-cols-4 items-center pointer-coarse:min-h-[64px]">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <div className={`h-5 w-5 ${MARK}`} />
              <div className={`h-2.5 w-10 ${MARK}`} />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">{messages.status.loading}</span>
    </div>
  );
}
