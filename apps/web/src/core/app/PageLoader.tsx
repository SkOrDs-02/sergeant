import { Skeleton } from "@shared/components/ui/Skeleton";
import { coreMessages as messages } from "@shared/i18n/uk.core";

/**
 * Skeleton-плейсхолдер, який використовується як Suspense fallback для
 * lazy-модулів. Замінив текстовий "Завантаження…" на скелетон, що
 * імітує реальну структуру хабу: шапка + 3 картки. Це різко скорочує
 * перцептивне очікування (немає порожнього екрану) й усуває CLS у
 * момент, коли модуль фактично приїжджає.
 *
 * motion-safe: `animate-pulse` вимикається при `prefers-reduced-motion`.
 *
 * Pulse живе на КОНТЕЙНЕРІ, а не на кожному Skeleton: 6 синхронних
 * animate-pulse — це 6 Animation-обʼєктів проти бюджету «max 2
 * concurrent» (Hard Rule #17), а візуально вони і так пульсують як
 * одне ціле. Один pulse на wrapper дає ідентичну картинку одним
 * обʼєктом (design-audit F8).
 */
interface PageLoaderProps {
  /**
   * `page` (типово): повноекранна сторінка з власною шапкою, перший кадр
   * застосунку (`HydrateFallback`) і окремі маршрути.
   * `section`: вкладка хаба (Зв'язки, Профіль, Налаштування). Шапку вже
   * малює хаб, тож скелет без псевдошапки: блок тексту і список рядків
   * зі значенням праворуч, як у цих вкладках.
   * `chat`: чат Сержанта (маршрут `/chat` і аркуш): шапка чату, порожня
   * стрічка і поле вводу знизу, а не картки.
   */
  variant?: "page" | "section" | "chat";
}

export function PageLoader({ variant = "page" }: PageLoaderProps) {
  if (variant === "section") return <SectionLoader />;
  if (variant === "chat") return <ChatLoader />;
  return (
    <div
      className="flex-1 flex flex-col px-4 py-4 gap-3 safe-area-pt-pb motion-safe:animate-pulse"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={messages.loaders.pageLoading}
    >
      <div className="flex items-center gap-3">
        <Skeleton pulse={false} className="h-10 w-10 rounded-lg" />
        <div className="flex-1 space-y-2">
          <Skeleton pulse={false} className="h-3.5 w-1/2" />
          <Skeleton pulse={false} className="h-3 w-1/3" />
        </div>
      </div>
      <Skeleton pulse={false} className="h-28 w-full" />
      <Skeleton pulse={false} className="h-20 w-full" />
      <Skeleton pulse={false} className="h-20 w-full" />
      <span className="sr-only">{messages.status.loading}</span>
    </div>
  );
}

function SectionLoader() {
  return (
    <div
      className="flex flex-col gap-3 px-4 py-3 motion-safe:animate-pulse"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={messages.loaders.pageLoading}
    >
      <div className="space-y-2">
        <Skeleton pulse={false} className="h-5 w-1/2" />
        <Skeleton pulse={false} className="h-3 w-full" />
        <Skeleton pulse={false} className="h-3 w-4/5" />
      </div>
      <Skeleton pulse={false} className="mt-2 h-10 w-full" />
      <div className="divide-y divide-line">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center justify-between py-3.5">
            <Skeleton pulse={false} className="h-4 w-32" />
            <Skeleton pulse={false} className="h-3.5 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ChatLoader() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col motion-safe:animate-pulse"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={messages.loaders.pageLoading}
    >
      <div className="flex min-h-[56px] items-center gap-3 px-4">
        <Skeleton pulse={false} className="h-6 w-28" />
        <div className="flex-1" />
        <Skeleton pulse={false} className="h-5 w-12" />
        <Skeleton pulse={false} className="h-6 w-6" />
      </div>
      <div className="flex-1" />
      <div className="space-y-2 px-4 pb-4">
        <Skeleton pulse={false} className="h-4 w-2/3" />
        <Skeleton pulse={false} className="h-12 w-full" />
      </div>
    </div>
  );
}
